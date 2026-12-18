import { NextResponse } from "next/server";
import crypto from "crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { initializeTransaction } from "@/lib/paystack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Starts a Paystack checkout for a premium plan. The price is read from the database, never from the
// browser. Access is only granted later, by complete_premium_order(), once Paystack confirms the payment.
export async function POST(request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Please log in first." }, { status: 401 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const planId = typeof body?.planId === "string" ? body.planId : null;
  const courseIds = Array.isArray(body?.schoolCourseIds)
    ? [...new Set(body.schoolCourseIds.filter((x) => typeof x === "string"))]
    : [];

  if (!planId || courseIds.length === 0 || courseIds.length > 10) {
    return NextResponse.json({ error: "Pick a plan and at least one course." }, { status: 400 });
  }

  const { data: profile } = await supabase.from("profiles").select("id, email, status").eq("id", user.id).maybeSingle();
  if (!profile || profile.status !== "active") {
    return NextResponse.json({ error: "Your account can't make payments right now." }, { status: 403 });
  }

  // Both lookups run as the logged-in student, so row level security applies.
  const { data: plan } = await supabase
    .from("premium_plans")
    .select("id, name, course_count, price_naira, active")
    .eq("id", planId)
    .maybeSingle();

  if (!plan || !plan.active) {
    return NextResponse.json({ error: "That plan isn't available." }, { status: 400 });
  }
  if (courseIds.length > plan.course_count) {
    return NextResponse.json({ error: `That plan covers up to ${plan.course_count} course(s).` }, { status: 400 });
  }

  // Only courses from the student's own school are returned.
  const { data: courses } = await supabase.from("school_courses").select("id").in("id", courseIds);
  if (!courses || courses.length !== courseIds.length) {
    return NextResponse.json({ error: "One of those courses isn't available to you." }, { status: 400 });
  }

  const amountKobo = Math.round(Number(plan.price_naira) * 100);
  const admin = createAdminClient();

  // A little protection against someone spamming the button.
  const { count: recentPending } = await admin
    .from("premium_orders")
    .select("id", { count: "exact", head: true })
    .eq("buyer_id", user.id)
    .eq("status", "pending")
    .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString());
  if ((recentPending || 0) >= 10) {
    return NextResponse.json({ error: "Too many unfinished payments. Please try again in a while." }, { status: 429 });
  }

  const reference = `PM-${crypto.randomUUID()}`;

  const { data: order, error: insertError } = await admin
    .from("premium_orders")
    .insert({
      reference,
      buyer_id: user.id,
      plan_id: plan.id,
      school_course_ids: courseIds,
      amount_kobo: amountKobo,
    })
    .select("id")
    .single();

  if (insertError || !order) {
    console.error("premium_orders insert failed:", insertError);
    return NextResponse.json({ error: "Couldn't start the payment. Please try again." }, { status: 500 });
  }

  // Always send the student back to the same site they paid from.
  const siteUrl = new URL(request.url).origin;

  try {
    const tx = await initializeTransaction({
      email: profile.email || user.email,
      amountKobo,
      reference,
      callbackUrl: `${siteUrl}/premium/callback`,
      metadata: { kind: "premium", order_id: order.id, student_id: user.id, plan_name: plan.name },
    });

    return NextResponse.json({ authorization_url: tx.authorization_url, reference });
  } catch (err) {
    console.error("Paystack initialize failed:", err);
    await admin
      .from("premium_orders")
      .update({ status: "failed", note: "Could not initialize with Paystack" })
      .eq("reference", reference);
    return NextResponse.json({ error: "Couldn't reach the payment provider. Please try again." }, { status: 502 });
  }
}

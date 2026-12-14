-- 34_lock_notify_and_lookup.sql
-- RUN THIS ONLY AFTER you have deployed the updated app/admin/applications/page.js.
-- (That page used to call notify() with the logged-in admin's session; it now uses the
-- server key. If you run this first, approve/reject still work but their notifications
-- silently stop.)
--
-- notify():  any signed-in user could send any notification, with any link, to any other
--            user. Other database functions (forum replies, ratings, payments) call it
--            from inside the database, which is not affected by this change.
-- lookup_user_by_email(): visitors who weren't logged in could ask "does this email have
--            an account?" The /report page only needs it for signed-in users.

revoke execute on function public.notify(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.notify(uuid, text, text, text, text) to service_role;

revoke execute on function public.lookup_user_by_email(text) from public, anon;

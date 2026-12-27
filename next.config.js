/** @type {import('next').NextConfig} */
const nextConfig = {
  // retired pages: old links and saved notifications land somewhere useful
  async redirects() {
    const to = (source, destination) => ({ source, destination, permanent: false });
    return [
      to("/courses/:path*", "/notes"),
      to("/progress/:courseId", "/progress"),
      to("/request-course", "/notes"),
      to("/payment-info", "/premium"),
      to("/payment/:path*", "/premium"),
      to("/tutor/:path*", "/dashboard"),
      to("/apply-tutor", "/dashboard"),
      to("/payouts", "/dashboard"),
      to("/wallet", "/dashboard"),
    ];
  },
};

module.exports = nextConfig;

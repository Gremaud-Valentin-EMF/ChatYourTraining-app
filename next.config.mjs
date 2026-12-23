/** @type {import('next').NextConfig} */
const nextConfig = {
  // L'application n'utilise pas next/image. L'optimiseur est désactivé car il
  // fait l'objet d'alertes de sécurité critiques dans Next.js 14.
  images: { unoptimized: true },
};

export default nextConfig;

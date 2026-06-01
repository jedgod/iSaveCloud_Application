# Cloudflare CDN Cache Rules
1. Cache `/cdn/previews/*` for 30 days.
2. Bypass cache for `/api/files/*/download`.
3. Use signed preview tokens with 5-minute TTL.
4. Enable WebP/AVIF image optimization.
5. Cache HLS/DASH video segments in R2.

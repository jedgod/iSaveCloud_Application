export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const token = url.searchParams.get("token");
    if (!token) return new Response("Missing token", { status: 401 });
    const upstream = `${env.ORIGIN_URL}${url.pathname}`;
    const response = await fetch(upstream, { headers: { "x-preview-token": token } });
    return new Response(response.body, { status: response.status, headers: { "cache-control": "private, max-age=300", "content-type": response.headers.get("content-type") || "application/octet-stream" } });
  }
};

const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const RECIPIENT = "flywithcruza@gmail.com";

Deno.serve(async (request) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };

  const respond = (status: number, sent = false) =>
    Response.json({ sent }, { status, headers: cors });

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return respond(405);
  if (Number(request.headers.get("content-length")) > 4096) return respond(413);

  let input;
  try {
    input = await request.json();
  } catch {
    return respond(400);
  }

  const name = typeof input?.name === "string" ? input.name.trim() : "";
  const email = typeof input?.email === "string" ? input.email.trim() : "";
  if (
    !name || name.length > 120 || /\p{Cc}/u.test(name) ||
    email.length > 254 || !EMAIL_PATTERN.test(email) || input.website
  ) return respond(400);

  const apiKey = Deno.env.get("RESEND_API_KEY");
  const sender = Deno.env.get("ACCESS_REQUEST_FROM_EMAIL");
  if (!apiKey || !sender) return respond(503);

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([name, email])));
  const requestKey = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");

  try {
    const delivery = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `numbers-to-fly-access/${requestKey}`,
      },
      body: JSON.stringify({
        from: sender,
        to: [RECIPIENT],
        reply_to: email,
        subject: "Numbers to Fly access request",
        text: `A visitor requested access to Numbers to Fly.\n\nName: ${name}\nEmail: ${email}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    await delivery.body?.cancel();
    if (!delivery.ok) console.error("Access request email rejected", delivery.status);
    return delivery.ok ? respond(200, true) : respond(502);
  } catch {
    console.error("Access request email provider unavailable");
    return respond(502);
  }
});

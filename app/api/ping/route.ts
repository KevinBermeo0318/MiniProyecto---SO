export const dynamic = "force-dynamic";

export async function GET() {
  const payload = Array.from({ length: 2500 }, (_, index) => ({ index, value: Math.sqrt(index) }));
  return Response.json({ ok: true, payload: payload.length, timestamp: Date.now() });
}

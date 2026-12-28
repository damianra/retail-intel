// Parses the raw LLM text into JSON validated against a zod schema.
// Extracts the first {...} block; throws when there is no JSON, it
// doesn't parse, or it fails the schema — the caller decides
// retry/fallback. Port of harness-langgraph's llm-json.js.

export function parseJsonResponse(content, schema) {
  const text = typeof content === 'string' ? content : String(content);
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error(`LLM returned no JSON: ${text.slice(0, 120)}`);
  }
  let data;
  try {
    data = JSON.parse(match[0]);
  } catch {
    throw new Error(`invalid LLM JSON: ${match[0].slice(0, 120)}`);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new Error(
      `LLM JSON fails the schema: ${parsed.error.issues[0]?.message}`,
    );
  }
  return parsed.data;
}

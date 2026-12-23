export interface AISettings {
  key: string;
  endpoint: string;
  model: string;
  audioReview?: boolean;
  rounds?: 1 | 2;
}
export async function requestJSON(
  settings: AISettings,
  system: string,
  input: unknown,
  signal?: AbortSignal,
  clip?: string,
) {
  const endpoint = new URL(settings.endpoint);
  if (
    endpoint.search ||
    endpoint.hash ||
    endpoint.username ||
    endpoint.password ||
    endpoint.protocol !== "https:" ||
    !settings.key.trim() ||
    !settings.model.trim()
  )
    throw Error("请检查 HTTPS 接口、模型和密钥");
  const response = await fetch(
    endpoint.href.replace(/\/$/, "") + "/chat/completions",
    {
      method: "POST",
      redirect: "error",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([
        AbortSignal.timeout(45000),
        ...(signal ? [signal] : []),
      ]),
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.key.trim()}`,
      },
      body: JSON.stringify({
        model: settings.model.trim(),
        temperature: 0,
        ...(clip
          ? {
              modalities: ["text"],
              stream: false,
              reasoning_effort: "none",
              response_format: { type: "json_object" },
            }
          : endpoint.hostname === "dashscope.aliyuncs.com"
            ? { enable_thinking: false }
            : {}),
        messages: clip
          ? [
              {
                role: "user",
                content: [
                  {
                    type: "input_audio",
                    input_audio: { data: clip, format: "wav" },
                  },
                  {
                    type: "text",
                    text: system + "\\n" + JSON.stringify(input),
                  },
                ],
              },
            ]
          : [
              { role: "system", content: system },
              { role: "user", content: JSON.stringify(input) },
            ],
      }),
    },
  );
  if (!response.ok) throw Error(`模型请求失败（${response.status}）`);
  const text = (await response.json()).choices?.[0]?.message?.content;
  if (typeof text !== "string" || text.length > 8192)
    throw Error("模型返回格式无效");
  return JSON.parse(
    text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1"),
  );
}
export async function askAdvice(
  settings: AISettings,
  candidates: { capo: number; score: number }[],
  summary: { notes: number; difficulty: string },
  signal?: AbortSignal,
): Promise<{ capo: number; reason: string }> {
  const data = await requestJSON(
    settings,
    'Choose one provided guitar capo candidate. Return JSON {"capo": integer, "reason": "brief Chinese explanation"}. Preserve the original key. Do not invent notes.',
    { summary, candidates },
    signal,
  );
  if (
    !Number.isInteger(data.capo) ||
    !candidates.some((c) => c.capo === data.capo) ||
    typeof data.reason !== "string" ||
    data.reason.length > 500
  )
    throw new Error("模型建议未通过候选校验");
  return data;
}

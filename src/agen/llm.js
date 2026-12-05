// Panggilan model (format OpenAI /chat/completions dengan tools). Satu-satunya tempat agent menyentuh jaringan.
function buatLLM(config, { fetchFn = fetch, batasMs = 60000 } = {}) {
  if (!config.ai) return null;
  const url = `${config.ai.baseUrl.replace(/\/$/, '')}/chat/completions`;

  async function sekali(messages, tools) {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.ai.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.ai.model, messages, ...(tools ? { tools, tool_choice: 'auto' } : {}), temperature: 0.5 }),
      signal: AbortSignal.timeout(batasMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    const pesan = (await res.json()).choices?.[0]?.message;
    if (!pesan || (!pesan.content && !pesan.tool_calls?.length)) throw new Error('jawaban kosong');
    return pesan;
  }

  // Satu kali percobaan ulang: gangguan sesaat dan jawaban kosong cukup sering pada model reasoning
  return async (messages, tools) => {
    try {
      return await sekali(messages, tools);
    } catch (err) {
      console.warn('⚠️  AI gagal, dicoba sekali lagi:', err.message);
      return sekali(messages, tools);
    }
  };
}

module.exports = { buatLLM };

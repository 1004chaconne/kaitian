const fs = require("node:fs");
const path = require("node:path");
const LOG = path.join(__dirname, "..", "coord-debug.log");
function jpegSize(dataUrl) {
  try {
    const buf = Buffer.from(dataUrl.split(",")[1], "base64");
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker)
      )
        return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  } catch {}
  return null;
}
function logSteps(label, model, url, steps) {
  try {
    const size = jpegSize(url || "");
    const row = {
      t: new Date().toISOString(),
      provider: label,
      model,
      image: size ? size.w + "x" + size.h : null,
      steps: (steps || []).map(({ action, x, y, text }) => ({
        action,
        x,
        y,
        text,
      })),
    };
    fs.appendFileSync(LOG, JSON.stringify(row) + "\n");
  } catch {}
}
const { conversation } = require("./conversation");
const { Speech } = require("./speech");
const { readMessage } = require("./chat-stream");
const { instructions } = require("./realtime");
const { tool, validate, LocalCommands } = require("./commands");
const uia = require("./uia");

class ChatCompletions {
  constructor(key, callbacks, request = fetch) {
    Object.assign(this, callbacks);
    this.shortcuts ??= new LocalCommands();
    this.key = key;
    this.request = request;
    this.history = [];
    this.rate = this.constructor.rate;
    this.speech = new Speech(
      () => {
        this.interrupt();
        this.status("Listening…");
      },
      (audio, pending) => this.ask(null, audio, pending),
      this.prepare,
      this.rate,
    );
  }
  audio(data) {
    this.speech.push(data);
  }
  async ask(text, audio, pending) {
    if (this.closed) return;
    this.turn?.abort();
    const { label } = this.constructor;
    const endpoint = this.constructor.endpoint ?? this.endpoint;
    const turn = pending?.controller ?? new AbortController();
    this.turn = turn;
    try {
      if (audio && this.speech.recognize) {
        this.arm();
        this.status("Transcribing locally…");
        text = await this.speech.transcript(audio, turn.signal, pending);
        if (turn.signal.aborted) return;
        if (text) this.partial?.(text);
        if (!text) return this.done("Listening…");
        const workflow = this.workflow?.(text);
        if (workflow) {
          const result = await workflow;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        const step = this.shortcuts.match(text, this.language);
        const numbered = this.numbers?.(text);
        if (numbered) {
          const result = await numbered;
          if (!turn.signal.aborted) this.done(result);
          return;
        }
        if (step) {
          const result = await this.act(validate([step]), true);
          if (turn.signal.aborted) return;
          this.shortcuts.completed(step);
          this.done(result || "Done · " + text);
          return;
        }
        if (this.point && (await this.point(text))) {
          if (!turn.signal.aborted) this.done("Marked");
          return;
        }
        if (turn.signal.aborted) return;
        audio = null;
      }
      const dialogue =
        !audio && conversation(text, this.history, this.preferences);
      const messages = dialogue || [
        { role: "system", content: instructions + "\n" + this.preferences },
        ...this.history,
      ];
      const prompt = audio
        ? {
            type: "input_audio",
            input_audio: { format: "wav", data: audio.split(",")[1] },
          }
        : { type: "text", text };
      const seen = new Set();
      let shotUrl = "";
      for (let i = 0; i < 20; i++) {
        this.arm();
        if (!dialogue) {
          this.status("Looking…");
          const url = await this.frame();
          shotUrl = url;
          if (turn.signal.aborted) return;
          const hint = this.observe && (await this.observe(url));
          if (turn.signal.aborted) return;
          // On Windows, attach the live UI Automation element table so the
          // model can click a named widget by its real position instead of
          // guessing 0-1000 pixels from the screenshot. Best-effort only.
          let uiaHint = "";
          if (!i && uia.enabled()) {
            const els = await uia.elements();
            uiaHint = uia.hint(els);
          }
          const content = [
            i
              ? { type: "text", text: "Updated screen after your actions." }
              : prompt,
            ...(hint ? [{ type: "text", text: hint }] : []),
            ...(uiaHint ? [{ type: "text", text: uiaHint }] : []),
            { type: "image_url", image_url: { url } },
          ];
          messages.push({ role: "user", content });
        }
        this.status("Thinking…");
        const requestSignal = AbortSignal.any([
          turn.signal,
          AbortSignal.timeout(90000),
        ]);
        const res = await this.request(endpoint, {
          method: "POST",
          redirect: "error",
          signal: requestSignal,
          headers: {
            ...(this.key ? { Authorization: "Bearer " + this.key } : {}),
            "Content-Type": "application/json",
            ...this.constructor.headers,
          },
          body: JSON.stringify({
            model: this.model,
            ...(this.constructor.stream ? { stream: true } : {}),
            messages,
            tools: dialogue
              ? undefined
              : [
                  {
                    type: "function",
                    function: {
                      name: tool.name,
                      description: tool.description,
                      parameters: tool.parameters,
                    },
                  },
                ],
            ...this.options?.(),
          }),
        });
        if (!res.ok)
          throw Error(
            {
              401: "Check your " + label + " API key.",
              402: label + " needs more credits.",
              429: label + " rate limit reached. Try again shortly.",
            }[res.status] ||
              label + " returned " + res.status + ". Check model availability.",
          );
        const message = await readMessage(
          res,
          requestSignal,
          (partial) => {
            if (!turn.signal.aborted) this.status(partial);
          },
          label,
        );
        if (turn.signal.aborted) return;
        if (!message) throw Error("No response from " + label + ".");
        if (!message.tool_calls?.length) {
          if (typeof message.content !== "string" || !message.content.trim())
            throw Error("No answer from this model.");
          this.history = [
            ...this.history,
            { role: "user", content: text || "Previous spoken request" },
            { role: "assistant", content: message.content },
          ].slice(-8);
          this.done(message.content);
          return;
        }
        if (
          dialogue ||
          message.tool_calls.length !== 1 ||
          !message.tool_calls[0]?.id ||
          message.tool_calls[0].function?.name !== tool.name
        )
          throw Error("Unsupported tool request.");
        const call = message.tool_calls[0];
        if (typeof call.id !== "string" || seen.has(call.id))
          throw Error("Paused · Duplicate tool request.");
        seen.add(call.id);
        let parsed;
        try {
          parsed = JSON.parse(call.function.arguments);
        } catch {
          throw Error("Invalid tool arguments from " + label + ".");
        }
        logSteps(label, this.model, shotUrl, parsed?.steps);
        const result = await this.act(validate(parsed?.steps));
        if (turn.signal.aborted) return;
        messages.at(-1).content.splice(1);
        messages.push(message, {
          role: "tool",
          tool_call_id: call.id,
          content: result || "Executed",
        });
      }
      throw Error("Paused after 20 steps.");
    } catch (e) {
      if (!turn.signal.aborted) this.fail(e.message);
    }
  }
  interrupt() {
    this.turn?.abort();
    this.speech.reset();
    this.cancel();
  }
  close() {
    this.closed = true;
    this.turn?.abort();
    this.speech.reset();
    this.history = [];
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = ChatCompletions;

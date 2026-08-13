// =============================================================================
// PromptVault Lite — Lokale TTS-Erkennung und Sprachausgabe
// =============================================================================
// Native providers are called only through controlled Tauri commands. Prompt
// text is passed as data, never interpolated into a shell command.

export type LocalTtsProvider =
  | "piper"
  | "speech_dispatcher"
  | "espeak_ng"
  | "web_speech"
  | "none";

export interface LocalTtsStatus {
  available: boolean;
  provider: LocalTtsProvider;
  message?: string;
  neural?: boolean;
}

export interface SpeakOptions {
  language?: string;
  voice?: string;
  rate?: number;
}

interface NativeTtsStatus {
  available: boolean;
  provider: LocalTtsProvider;
  neural: boolean;
  model_installed: boolean;
  message: string;
}

const MAX_TTS_TEXT_LENGTH = 600;

let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let isCurrentlySpeaking = false;

function isTauriContext(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

async function detectNativeTts(): Promise<NativeTtsStatus | null> {
  if (!isTauriContext()) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<NativeTtsStatus>("detect_local_tts");
  } catch {
    return null;
  }
}

async function invokeNativeStop(): Promise<void> {
  if (!isTauriContext()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("stop_local_tts");
  } catch {
    // Older Tauri builds remain usable with Web Speech.
  }
}

function releaseActiveAudio(): void {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.currentTime = 0;
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
}

function playPiperAudio(bytes: number[]): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (typeof Audio === "undefined" || typeof URL === "undefined") {
    return Promise.reject(
      new Error("Lokale Audiowiedergabe ist nicht verfügbar."),
    );
  }

  releaseActiveAudio();
  const audio = new Audio();
  const blob = new Blob([Uint8Array.from(bytes)], { type: "audio/wav" });
  const url = URL.createObjectURL(blob);
  activeAudio = audio;
  activeAudioUrl = url;
  audio.src = url;

  return new Promise<void>((resolve, reject) => {
    audio.onended = () => {
      releaseActiveAudio();
      isCurrentlySpeaking = false;
      resolve();
    };
    audio.onerror = () => {
      releaseActiveAudio();
      isCurrentlySpeaking = false;
      reject(new Error("Die lokale Audiodatei konnte nicht abgespielt werden."));
    };
    void audio.play().catch((error: unknown) => {
      releaseActiveAudio();
      isCurrentlySpeaking = false;
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

function isWebSpeechAvailable(): boolean {
  if (typeof window === "undefined") return false;
  const synth = window.speechSynthesis;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!synth) return false;
  try {
    return synth
      .getVoices()
      .some((voice) => voice.lang.startsWith("de") || voice.lang.startsWith("en"));
  } catch {
    return false;
  }
}

/** Detects the best available local provider without downloading anything. */
export async function detectLocalTts(): Promise<LocalTtsStatus> {
  const nativeStatus = await detectNativeTts();
  if (nativeStatus?.available) {
    return {
      available: true,
      provider: nativeStatus.provider,
      neural: nativeStatus.neural,
      message: nativeStatus.message,
    };
  }

  if (isWebSpeechAvailable()) {
    return {
      available: true,
      provider: "web_speech",
      neural: false,
      message: "Web Speech API verfügbar.",
    };
  }

  return {
    available: false,
    provider: "none",
    neural: false,
    message:
      nativeStatus?.message ??
      "Kein lokaler TTS-Provider verfügbar. Die Kurzbeschreibung bleibt sichtbar.",
  };
}

export function isSpeechSupported(): boolean {
  return isWebSpeechAvailable();
}

/** Speak sanitized short text through the selected local provider. */
export async function speakLocalText(
  text: string,
  options?: SpeakOptions,
): Promise<void> {
  await stopLocalSpeech();

  const { sanitizeForAudio } = await import("@/lib/promptAudioSummary");
  const sanitized = sanitizeForAudio(text);
  const safeText =
    sanitized.length > MAX_TTS_TEXT_LENGTH || text.length > MAX_TTS_TEXT_LENGTH
      ? sanitized.slice(0, MAX_TTS_TEXT_LENGTH - 3) + "..."
      : sanitized;
  if (!safeText.trim()) return;

  const nativeStatus = await detectNativeTts();
  if (nativeStatus?.available && isTauriContext()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      isCurrentlySpeaking = true;
      if (nativeStatus.provider === "piper") {
        const bytes = await invoke<number[]>("synthesize_piper", {
          text: safeText,
        });
        await playPiperAudio(bytes);
        return;
      }
      if (
        nativeStatus.provider === "speech_dispatcher" ||
        nativeStatus.provider === "espeak_ng"
      ) {
        await invoke("speak_system_tts", {
          provider: nativeStatus.provider,
          text: safeText,
        });
        isCurrentlySpeaking = false;
        return;
      }
    } catch (error) {
      isCurrentlySpeaking = false;
      if (error instanceof Error && error.message.includes("gestoppt")) {
        return;
      }
      if (nativeStatus.provider === "piper") {
        for (const fallbackProvider of ["speech_dispatcher", "espeak_ng"] as const) {
          try {
            await invoke("speak_system_tts", {
              provider: fallbackProvider,
              text: safeText,
            });
            return;
          } catch {
            // Try the next local provider before falling back to Web Speech.
          }
        }
      }
      // A native provider failure must not remove the browser fallback.
      if (!isWebSpeechAvailable()) {
        throw error instanceof Error ? error : new Error(String(error));
      }
    }
  }

  // Web Speech remains the browser and native-runtime fallback.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (typeof window === "undefined" || !window.speechSynthesis) return;

  await new Promise<void>((resolve, reject) => {
    try {
      const synth = window.speechSynthesis;
      const utterance = new SpeechSynthesisUtterance(safeText);
      utterance.lang = options?.language ?? "de-DE";
      utterance.rate = options?.rate ?? 0.9;
      const voices = synth.getVoices();
      utterance.voice =
        voices.find((voice) => voice.lang.startsWith("de")) ??
        voices.find((voice) => voice.lang.startsWith("en")) ??
        null;
      utterance.onstart = () => {
        isCurrentlySpeaking = true;
      };
      utterance.onend = () => {
        isCurrentlySpeaking = false;
        resolve();
      };
      utterance.onerror = (event) => {
        isCurrentlySpeaking = false;
        if (event.error === "canceled" || event.error === "interrupted") {
          resolve();
        } else {
          reject(new Error(event.error));
        }
      };
      synth.speak(utterance);
    } catch (error) {
      isCurrentlySpeaking = false;
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** Stop browser audio and any active native TTS process. */
export async function stopLocalSpeech(): Promise<void> {
  releaseActiveAudio();
  await invokeNativeStop();

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (typeof window !== "undefined" && window.speechSynthesis) {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) synth.cancel();
  }
  isCurrentlySpeaking = false;
  await new Promise<void>((resolve) => setTimeout(resolve, 50));
}

export function isSpeaking(): boolean {
  return isCurrentlySpeaking;
}

export function getIsSpeaking(): boolean {
  return isCurrentlySpeaking;
}

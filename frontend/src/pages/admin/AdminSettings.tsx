import { useEffect, useState } from 'react';
import { AdminApi } from '@/api/endpoints';
import type { LlmProvider, LlmSettings, OllamaModel, OllamaStatus } from '@/types';
import { toast } from '@/components/Toast';
import { getApiError } from '@/api/client';
import { useAuthStore } from '@/store/auth';
import { SignInSection } from '@/components/SignInSection';

function fmtSize(bytes?: number): string {
  if (!bytes) return '';
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / 1024 ** 2;
  return `${mb.toFixed(0)} MB`;
}

export function AdminSettingsPage() {
  const [data, setData] = useState<LlmSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      setData(await AdminApi.getLlmSettings());
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const switchProvider = async (provider: LlmProvider) => {
    if (!data || data.provider === provider) return;
    setBusy(true);
    try {
      await AdminApi.setLlmProvider(provider);
      toast.success(provider === 'ollama' ? 'Ollama (lokal) aktiv' : 'Claude (Cloud) aktiv');
      await load();
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const setOllama = async (model: string | null) => {
    setBusy(true);
    try {
      await AdminApi.setOllamaModel(model);
      toast.success(model ? `Ollama-Modell: ${model}` : 'Ollama auf Standard zurückgesetzt');
      await load();
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const setOllamaVision = async (model: string | null) => {
    setBusy(true);
    try {
      await AdminApi.setOllamaVisionModel(model);
      toast.success(model ? `Vision-Modell: ${model}` : 'Vision-Modell auf Standard zurückgesetzt');
      await load();
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const setAnthropic = async (model: string | null) => {
    setBusy(true);
    try {
      await AdminApi.setAnthropicModel(model);
      toast.success(model ? `Claude-Modell: ${model}` : 'Claude auf Standard zurückgesetzt');
      await load();
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const setAnthropicKey = async (key: string | null) => {
    setBusy(true);
    try {
      await AdminApi.setAnthropicApiKey(key);
      toast.success(key ? 'API-Key gespeichert' : 'API-Key entfernt');
      await load();
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold">Einstellungen</h1>
        <p className="text-sm text-muted">Globale System-Einstellungen für alle Nutzer.</p>
      </div>

      <div className="mb-6">
        <SignInSection />
      </div>

      <section className="card p-6">
        <div className="mb-4">
          <h2 className="font-semibold">KI für ganz Lyst</h2>
          <p className="text-sm text-muted">
            Diese Auswahl gilt für alle Nutzer und alle KI-Funktionen, auch für automatische Kategorien,
            Notizen, Rezepte, Fotos, Nährwerte und Pflanzen. Änderungen gelten ab der nächsten Anfrage.
            Bei Claude werden die benötigten Inhalte an Anthropic gesendet. Dabei können Kosten entstehen.
            Mit Ollama bleiben KI-Anfragen auf dem eigenen Server.
          </p>
        </div>

        {loading ? (
          <div className="text-muted/70 py-6 text-center">Lade…</div>
        ) : data ? (
          <>
            <div className="flex gap-1 bg-surface border border-line rounded-xl p-1 mb-5">
              <button
                onClick={() => switchProvider('ollama')}
                disabled={busy}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition ${
                  data.provider === 'ollama' ? 'bg-surface shadow-sm' : 'text-muted hover:bg-surface/60'
                }`}
              >
                Ollama (lokal)
              </button>
              <button
                onClick={() => switchProvider('anthropic')}
                disabled={busy}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition ${
                  data.provider === 'anthropic' ? 'bg-surface shadow-sm' : 'text-muted hover:bg-surface/60'
                }`}
              >
                Claude (Cloud)
              </button>
            </div>

            {data.provider === 'ollama' ? (
              <OllamaSection
                data={data.ollama}
                onSelectText={setOllama}
                onSelectVision={setOllamaVision}
                busy={busy}
                onReload={load}
              />
            ) : (
              <AnthropicSection
                data={data.anthropic}
                onSelect={setAnthropic}
                onSaveKey={setAnthropicKey}
                busy={busy}
              />
            )}
          </>
        ) : null}
      </section>

      {data?.provider === 'ollama' && <OllamaStatusSection />}
      <TestEmailSection />
    </div>
  );
}

function OllamaStatusSection() {
  const [status, setStatus] = useState<OllamaStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setStatus(await AdminApi.getOllamaStatus());
    } catch (e) {
      toast.error(getApiError(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <section className="card p-6 mt-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Ollama-Status</h2>
          <p className="text-sm text-muted">
            Welche Modelle hat Ollama gerade im Speicher? Dank{' '}
            <code className="bg-page px-1 py-0.5 rounded">keep_alive</code> sollte das Text-Modell
            permanent geladen sein — Antworten kommen dann sofort.
          </p>
        </div>
        <button className="text-brand text-sm hover:underline shrink-0" onClick={load} disabled={loading}>
          Aktualisieren
        </button>
      </div>

      {loading && !status ? (
        <div className="text-muted/70 py-4 text-center text-sm">Lade…</div>
      ) : status ? (
        <>
          <div className="grid sm:grid-cols-2 gap-3 mb-4 text-xs">
            <div className="rounded-lg border border-line p-3">
              <div className="text-muted">Text-Modell</div>
              <div className="font-medium font-mono mt-1">{status.configured.text_model}</div>
              <div className="text-muted mt-0.5">
                keep_alive:{' '}
                <code className="bg-page px-1 py-0.5 rounded">{status.configured.text_keep_alive}</code>
              </div>
            </div>
            <div className="rounded-lg border border-line p-3">
              <div className="text-muted">Vision-Modell</div>
              <div className="font-medium font-mono mt-1">{status.configured.vision_model || '—'}</div>
              <div className="text-muted mt-0.5">
                keep_alive:{' '}
                <code className="bg-page px-1 py-0.5 rounded">{status.configured.vision_keep_alive}</code>
              </div>
            </div>
          </div>

          {status.error ? (
            <div className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3">
              {status.error}
            </div>
          ) : status.loaded.length === 0 ? (
            <div className="text-sm text-muted bg-page border border-line rounded-lg p-3">
              Aktuell ist kein Modell geladen. Beim nächsten Aufruf zahlst du den Lade-Aufwand —
              prüfe die <code className="bg-surface px-1 py-0.5 rounded">keep_alive</code>-Werte.
            </div>
          ) : (
            <ul className="divide-y divide-line border border-line rounded-xl">
              {status.loaded.map((m, i) => {
                const name = m.name || m.model || 'unbekannt';
                const sizeGb = m.size_vram || m.size;
                return (
                  <li key={`${name}-${i}`} className="p-3 flex items-center gap-3">
                    <span className="size-2 rounded-full bg-brand shrink-0" title="Im Speicher" />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium font-mono truncate">{name}</div>
                      <div className="text-xs text-muted flex flex-wrap gap-x-3">
                        {m.details?.parameter_size && <span>{m.details.parameter_size}</span>}
                        {m.details?.quantization_level && <span>{m.details.quantization_level}</span>}
                        {sizeGb && <span>{(sizeGb / 1024 ** 3).toFixed(1)} GB im RAM</span>}
                        {m.expires_at && <span>läuft ab: {new Date(m.expires_at).toLocaleTimeString('de-DE')}</span>}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : null}
    </section>
  );
}

function OllamaSection({
  data,
  onSelectText,
  onSelectVision,
  busy,
  onReload,
}: {
  data: LlmSettings['ollama'];
  onSelectText: (model: string | null) => Promise<void>;
  onSelectVision: (model: string | null) => Promise<void>;
  busy: boolean;
  onReload: () => Promise<void>;
}) {
  // Vision picker: only vision-capable models, but always keep the currently
  // selected one visible even if the heuristic missed it.
  const visionModels = data.models.filter((m) => m.vision || m.name === data.vision_selected);

  return (
    <div>
      <div className="flex items-center justify-between mb-3 text-xs text-muted flex-wrap gap-2">
        <span>
          Server: <code className="bg-page px-1.5 py-0.5 rounded">{data.base_url}</code>
        </span>
        <button className="text-brand hover:underline" onClick={onReload} disabled={busy}>
          Liste neu laden
        </button>
      </div>
      {data.error ? (
        <div className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3">
          {data.error}
          <div className="text-xs mt-1 text-danger">
            Prüfe ob Ollama läuft und über die konfigurierte URL erreichbar ist.
          </div>
        </div>
      ) : data.models.length === 0 ? (
        <div className="text-muted/70 py-6 text-center">
          Keine Modelle installiert. Per <code className="bg-page px-1.5 py-0.5 rounded">ollama pull &lt;modell&gt;</code> auf dem Ollama-Host eines installieren.
        </div>
      ) : (
        <div className="space-y-6">
          <ModelPicker
            heading="Text-Modell"
            sub="Für alle Textaufgaben einschließlich der automatischen Kategorisierung."
            name="ollama-text-model"
            models={data.models}
            selected={data.selected}
            envDefault={data.env_default}
            isOverride={data.is_override}
            onSelect={onSelectText}
            busy={busy}
          />
          <ModelPicker
            heading="Vision-Modell"
            sub="Für den Foto-Import. Nur Vision-fähige Modelle — z. B. llama3.2-vision, minicpm-v, qwen2.5vl."
            name="ollama-vision-model"
            models={visionModels}
            selected={data.vision_selected}
            envDefault={data.vision_env_default}
            isOverride={data.vision_is_override}
            onSelect={onSelectVision}
            busy={busy}
            emptyHint="Kein Vision-Modell installiert. Per ollama pull llama3.2-vision (oder minicpm-v) eines hinzufügen, dann die Liste oben neu laden."
          />
        </div>
      )}
    </div>
  );
}

function ModelPicker({
  heading,
  sub,
  name,
  models,
  selected,
  envDefault,
  isOverride,
  onSelect,
  busy,
  emptyHint,
}: {
  heading: string;
  sub: string;
  name: string;
  models: OllamaModel[];
  selected: string;
  envDefault: string;
  isOverride: boolean;
  onSelect: (model: string | null) => Promise<void>;
  busy: boolean;
  emptyHint?: string;
}) {
  return (
    <div>
      <div className="mb-2">
        <h3 className="text-sm font-semibold text-ink">{heading}</h3>
        <p className="text-xs text-muted">{sub}</p>
      </div>
      {models.length === 0 ? (
        <div className="text-xs text-muted bg-page border border-line rounded-lg p-3">
          {emptyHint || 'Keine passenden Modelle.'}
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line border border-line rounded-xl">
            {models.map((m) => {
              const isSelected = selected === m.name;
              return (
                <li key={m.name} className={`p-3 flex items-center gap-3 ${isSelected ? 'bg-brand-50' : ''}`}>
                  <input
                    type="radio"
                    name={name}
                    checked={isSelected}
                    onChange={() => !isSelected && onSelect(m.name)}
                    disabled={busy}
                    className="size-4 accent-brand"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium">{m.name}</div>
                    <div className="text-xs text-muted flex flex-wrap gap-x-3">
                      {m.details?.parameter_size && <span>{m.details.parameter_size} Parameter</span>}
                      {m.details?.quantization_level && <span>{m.details.quantization_level}</span>}
                      {m.details?.family && <span>{m.details.family}</span>}
                      {m.size && <span>{fmtSize(m.size)}</span>}
                    </div>
                  </div>
                  {isSelected && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-brand text-white shrink-0">Aktiv</span>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
            <span>
              Standard aus <code className="bg-page px-1.5 py-0.5 rounded">.env</code>:{' '}
              <code className="bg-page px-1.5 py-0.5 rounded">{envDefault}</code>
            </span>
            {isOverride && (
              <button
                type="button"
                className="text-brand hover:underline"
                onClick={() => onSelect(null)}
                disabled={busy}
              >
                Auf Standard zurücksetzen
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function AnthropicSection({
  data,
  onSelect,
  onSaveKey,
  busy,
}: {
  data: LlmSettings['anthropic'];
  onSelect: (model: string | null) => Promise<void>;
  onSaveKey: (key: string | null) => Promise<void>;
  busy: boolean;
}) {
  const [keyInput, setKeyInput] = useState('');

  return (
    <div>
      <div className="border border-line rounded-xl p-3 mb-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div className="font-medium text-sm">API-Key</div>
          <div className="text-xs text-muted">
            {data.api_key_source === 'admin' && <>Aus dem Admin-Portal · <code>{data.api_key_hint}</code></>}
            {data.api_key_source === 'env' && (
              <>
                Aus <code className="bg-page px-1 py-0.5 rounded">.env</code> · <code>{data.api_key_hint}</code>
              </>
            )}
            {!data.has_api_key && 'Kein Key hinterlegt'}
          </div>
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (keyInput.trim()) void onSaveKey(keyInput.trim());
          }}
        >
          <input
            aria-label="Anthropic-API-Key"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            className="input flex-1 min-w-[220px]"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder={data.has_api_key ? 'Neuen Key eintragen' : 'sk-ant-…'}
            disabled={busy}
          />
          <button type="submit" className="btn-primary" disabled={busy || !keyInput.trim()}>
            Speichern
          </button>
          {data.api_key_source === 'admin' && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => onSaveKey(null)}>
              Entfernen
            </button>
          )}
        </form>
        <p className="mt-2 text-xs text-muted">
          Der Key wird nur gespeichert, wenn Anthropic ihn akzeptiert, und verschlüsselt abgelegt.
          {data.api_key_source === 'admin' && ' „Entfernen“ nutzt wieder den Key aus der .env, falls dort einer steht.'}
        </p>
      </div>
      {!data.has_api_key && (
        <div className="text-sm text-amber-700 bg-amber-50 border border-amber-100 rounded-lg p-3 mb-3">
          <strong>Kein API-Key hinterlegt.</strong> Alle KI-Funktionen benötigen einen gültigen Schlüssel, wenn Claude aktiv ist. Die Liste unten ist dann nur
          eine Auswahl der gängigen Modelle.
        </div>
      )}
      {data.error && (
        <div className="text-sm text-danger bg-danger-50 border border-danger/30 rounded-lg p-3 mb-3">
          <strong>Modellliste konnte nicht geladen werden:</strong> {data.error}. Angezeigt wird eine Auswahl der
          gängigen Modelle.
        </div>
      )}
      <ul className="divide-y divide-line border border-line rounded-xl">
        {data.models.map((m) => {
          const isSelected = data.selected === m.id;
          return (
            <li key={m.id} className={`p-3 flex items-center gap-3 ${isSelected ? 'bg-brand-50' : ''}`}>
              <input
                type="radio"
                name="anthropic-model"
                checked={isSelected}
                onChange={() => !isSelected && onSelect(m.id)}
                disabled={busy}
                className="size-4 accent-brand"
              />
              <div className="flex-1 min-w-0">
                <div className="font-medium">{m.name}</div>
                {m.description && <div className="text-xs text-muted">{m.description}</div>}
                <code className="text-[10px] text-muted/70">{m.id}</code>
              </div>
              {isSelected && (
                <span className="text-xs px-2 py-0.5 rounded-full bg-brand text-white shrink-0">Aktiv</span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <span>
          Standard aus <code className="bg-page px-1.5 py-0.5 rounded">.env</code>:{' '}
          <code className="bg-page px-1.5 py-0.5 rounded">{data.env_default}</code>
        </span>
        {data.is_override && (
          <button
            type="button"
            className="text-brand hover:underline"
            onClick={() => onSelect(null)}
            disabled={busy}
          >
            Auf Standard zurücksetzen
          </button>
        )}
      </div>
    </div>
  );
}

function TestEmailSection() {
  const myEmail = useAuthStore((s) => s.email);
  const [to, setTo] = useState('');
  const [sending, setSending] = useState(false);
  const [lastResult, setLastResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (myEmail) setTo(myEmail);
  }, [myEmail]);

  const send = async () => {
    if (!to.trim()) return;
    setSending(true);
    setLastResult(null);
    try {
      const r = await AdminApi.sendTestEmail(to.trim());
      setLastResult({ ok: true, message: `Test-E-Mail an ${r.to} versendet.` });
      toast.success('Test-E-Mail versendet');
    } catch (e) {
      const msg = getApiError(e);
      setLastResult({ ok: false, message: msg });
      toast.error(msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="card p-6 mt-6">
      <div className="mb-4">
        <h2 className="font-semibold">E-Mail-Versand testen</h2>
        <p className="text-sm text-muted">
          Sendet eine kurze Test-Mail über SMTP. Prüft Server, Zugangsdaten und Absenderadresse auf einen Schlag.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="E-Mail-Adresse für Testmail"
          type="email"
          className="input flex-1 min-w-[220px]"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder="empfaenger@example.com"
          disabled={sending}
        />
        <button className="btn-primary" disabled={sending || !to.trim()} onClick={send}>
          {sending ? 'Sende…' : 'Test senden'}
        </button>
      </div>
      {lastResult && (
        <div
          className={`mt-3 text-sm rounded-lg border p-3 ${
            lastResult.ok
              ? 'text-brand-700 bg-brand-50 border-brand-100'
              : 'text-danger bg-danger-50 border-danger/30'
          }`}
        >
          {lastResult.message}
        </div>
      )}
    </section>
  );
}

// Ajustes persistidos (vía IPC) y estado de los proveedores.
import { useCallback, useEffect, useRef, useState } from 'react';

export function useSettings() {
  const [settings, setSettings] = useState(null);

  useEffect(() => {
    let cancelled = false;
    window.api.getSettings().then((s) => {
      if (!cancelled) setSettings(s);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const update = useCallback(async (key, value) => {
    const all = await window.api.setSetting(key, value);
    setSettings(all);
    return all;
  }, []);

  const updateMany = useCallback(async (patch) => {
    let all = null;
    for (const [key, value] of Object.entries(patch)) {
      all = await window.api.setSetting(key, value);
    }
    if (all) setSettings(all);
    return all;
  }, []);

  return { settings, loaded: !!settings, update, updateMany };
}

// Estado de DeepSeek / Claude (key configurada, CLI detectado…).
export function useProviderStatus(settings) {
  const [status, setStatus] = useState(null);
  const [checking, setChecking] = useState(false);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    setChecking(true);
    try {
      const s = await window.api.getProviderStatus();
      if (mine === seq.current) setStatus(s);
    } finally {
      if (mine === seq.current) setChecking(false);
    }
  }, []);

  const deps = settings
    ? [settings.deepseekApiKey, settings.anthropicApiKey, settings.claudeMode, settings.claudeCliPath].join('|')
    : null;

  useEffect(() => {
    if (deps === null) return;
    refresh();
  }, [deps, refresh]);

  return { status, checking, refresh };
}

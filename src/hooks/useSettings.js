// Hook para leer/escribir la configuración persistida via IPC.
import { useCallback, useEffect, useState } from 'react';

export function useSettings() {
  const [settings, setSettings] = useState({
    deepseekApiKey: '',
    lastProjectFolder: '',
    defaultModel: 'deepseek',
  });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    window.api.getSettings().then((s) => {
      if (!cancelled) {
        setSettings(s);
        setLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateSetting = useCallback(async (key, value) => {
    await window.api.setSetting(key, value);
    setSettings((prev) => ({ ...prev, [key]: value }));
  }, []);

  return { settings, updateSetting, loaded };
}

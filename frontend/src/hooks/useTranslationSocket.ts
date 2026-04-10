import { useEffect, useRef, useState, useCallback } from 'react';

export interface ServerMessage {
  type: string;
  [key: string]: unknown;
}

export type MessageHandler = (msg: ServerMessage) => void;

export interface UseTranslationSocketReturn {
  connected: boolean;
  send: (data: string | ArrayBuffer | Blob) => void;
}

/**
 * Manages a WebSocket connection to the translation server.
 * Reconnects automatically every 3 seconds on disconnect.
 */
export function useTranslationSocket(
  role: 'operator' | 'viewer',
  onMessage: MessageHandler
): UseTranslationSocketReturn {
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const onMessageRef = useRef<MessageHandler>(onMessage);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  // Always call the latest handler without re-creating the socket
  useEffect(() => {
    onMessageRef.current = onMessage;
  });

  const send = useCallback((data: string | ArrayBuffer | Blob) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(data);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const connect = () => {
      if (!mountedRef.current) return;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      // In Vite dev mode the frontend runs on a different port than the server
      const host = import.meta.env.DEV
        ? `${window.location.hostname}:3000`
        : window.location.host;

      const ws = new WebSocket(`${protocol}//${host}/?role=${role}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (mountedRef.current) setConnected(true);
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        setConnected(false);
        reconnectTimerRef.current = setTimeout(connect, 3000);
      };

      ws.onerror = () => {
        ws.close();
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        try {
          const msg = JSON.parse(event.data) as ServerMessage;
          onMessageRef.current(msg);
        } catch {
          /* ignore malformed messages */
        }
      };
    };

    connect();

    return () => {
      mountedRef.current = false;
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [role]);

  return { connected, send };
}

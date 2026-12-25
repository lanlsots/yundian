import { useEffect, useRef, useState } from 'react';
import yundianLogo from '../../assets/yundian-logo.png';

interface SplashScreenProps {
  ready: boolean;
  language?: 'zh-CN' | 'en-US';
  onFinished?: () => void;
}

const MIN_VISIBLE_MS = 1150;
const EXIT_MS = 380;

export function SplashScreen({
  ready,
  language = 'zh-CN',
  onFinished,
}: SplashScreenProps) {
  const [minElapsed, setMinElapsed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const t = window.setTimeout(() => setMinElapsed(true), prefersReduced ? 120 : MIN_VISIBLE_MS);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!ready || !minElapsed) return;
    setLeaving(true);
  }, [ready, minElapsed]);

  useEffect(() => {
    if (!leaving) return;
    const t = window.setTimeout(() => {
      setGone(true);
      onFinishedRef.current?.();
    }, EXIT_MS);
    return () => window.clearTimeout(t);
  }, [leaving]);

  if (gone) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`yd-splash ${leaving ? 'yd-splash-leaving' : ''}`}
    >
      <div className="yd-splash-ambient" aria-hidden="true" />

      <div className="yd-splash-stage">
        <div className="yd-splash-emblem-wrap">
          <span className="yd-splash-ring yd-splash-ring-1" aria-hidden="true" />
          <span className="yd-splash-ring yd-splash-ring-2" aria-hidden="true" />
          <img
            src={yundianLogo}
            alt="Yundian Logo"
            className="yd-splash-logo"
            draggable={false}
          />
        </div>

        <div className="yd-splash-brand">
          <div className="yd-splash-title">云点</div>
          <div className="yd-splash-subtitle">YUNDIAN</div>
        </div>

        <div className="yd-splash-progress" aria-hidden="true">
          <span className="yd-splash-progress-bar" />
        </div>

        <div className="yd-splash-hint">
          {language === 'en-US'
            ? 'Warming up local knowledge graph…'
            : '正在唤醒本地知识图谱…'}
        </div>
      </div>
    </div>
  );
}

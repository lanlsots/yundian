import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number;
  title?: string;
  onFallbackAction?: () => void;
  fallbackActionLabel?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[Yundian ErrorBoundary]', error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div
        role="alert"
        data-testid="error-boundary-fallback"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          width: '100%',
          padding: 24,
          background: 'var(--bg-canvas, #fcfcfd)',
          color: 'var(--text-primary, #18181c)',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            maxWidth: 460,
            width: '100%',
            padding: 20,
            borderRadius: 12,
            border: '1px solid var(--border-subtle, #e5e5eb)',
            background: 'var(--bg-surface, #ffffff)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <div style={{ fontSize: 14, fontWeight: 650, color: 'var(--danger, #d93f4c)' }}>
            {this.props.title ?? '界面渲染遇到异常'}
          </div>
          <p
            style={{
              marginTop: 8,
              fontSize: 12,
              lineHeight: 1.55,
              color: 'var(--text-secondary, #4c4c57)',
              wordBreak: 'break-word',
              fontFamily: 'var(--font-mono, monospace)',
            }}
          >
            {error.message || String(error)}
          </p>
          <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              style={{
                padding: '6px 12px',
                borderRadius: 7,
                border: 'none',
                background: 'var(--accent, #4f6ef7)',
                color: '#ffffff',
                fontSize: 12,
                fontWeight: 500,
                cursor: 'pointer',
              }}
            >
              重试
            </button>
            {this.props.onFallbackAction && (
              <button
                type="button"
                onClick={() => {
                  this.props.onFallbackAction?.();
                  this.setState({ error: null });
                }}
                style={{
                  padding: '6px 12px',
                  borderRadius: 7,
                  border: '1px solid var(--border-subtle, #e5e5eb)',
                  background: 'var(--bg-canvas, #fcfcfd)',
                  color: 'var(--text-primary, #18181c)',
                  fontSize: 12,
                  cursor: 'pointer',
                }}
              >
                {this.props.fallbackActionLabel ?? '切回实时模式'}
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '6px 12px',
                borderRadius: 7,
                border: '1px solid var(--border-subtle, #e5e5eb)',
                background: 'var(--bg-canvas, #fcfcfd)',
                color: 'var(--text-primary, #18181c)',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              刷新界面
            </button>
          </div>
        </div>
      </div>
    );
  }
}

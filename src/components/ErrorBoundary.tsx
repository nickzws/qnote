import React from "react";

type ErrorBoundaryProps = {
  children: React.ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
};

type ErrorBoundaryState = {
  hasError: boolean;
  message: string;
};

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown) {
    console.error("[Qingji ErrorBoundary]", error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="qj-error-boundary" role="alert">
          <h3>{this.props.fallbackTitle || "页面渲染遇到异常"}</h3>
          <p>{this.state.message || "已拦截异常，避免应用崩溃。"}</p>
          <div className="qj-error-boundary-actions">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: "" });
                this.props.onReset?.();
              }}
            >
              重新加载
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

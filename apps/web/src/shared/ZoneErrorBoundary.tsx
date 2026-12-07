import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "../ui";

interface ZoneErrorBoundaryProps {
  zoneName?: string;
  children: ReactNode;
}

interface ZoneErrorBoundaryState {
  error: Error | null;
}

export class ZoneErrorBoundary extends Component<ZoneErrorBoundaryProps, ZoneErrorBoundaryState> {
  state: ZoneErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ZoneErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ZoneErrorBoundary]", this.props.zoneName ?? "zone", error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    if (this.state.error) {
      return (
        <div className="porta-zone-error" role="alert">
          <strong>{this.props.zoneName ?? "当前工作区"} 加载失败</strong>
          <p className="porta-zone-error-msg mono">
            {this.state.error.message || String(this.state.error)}
          </p>
          <Button size="sm" variant="primary" onClick={this.handleReset}>
            重新加载分区
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

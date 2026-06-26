import React from 'react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 12, color: 'var(--vscode-errorForeground, red)' }}>
          <h3 style={{ marginBottom: 8 }}>❌ React Error</h3>
          <pre style={{
            fontSize: 11,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
            background: 'var(--vscode-textBlockQuote-background)',
            padding: 8,
            borderLeft: '3px solid var(--vscode-errorForeground)',
          }}>
            {this.state.error?.message}
            {'\n\n'}
            {this.state.error?.stack}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

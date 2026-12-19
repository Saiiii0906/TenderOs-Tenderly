import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { Button } from '../components/ui';
import { InlineAlert } from '../components/feedback';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected interface error occurred.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Tenderly UI ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: 32, maxWidth: 640, margin: '48px auto' }}>
          <InlineAlert
            tone="error"
            title="Something went wrong rendering this view"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => this.setState({ hasError: false, message: '' })}
              >
                Reload View
              </Button>
            }
          >
            {this.state.message}
          </InlineAlert>
        </div>
      );
    }
    return this.props.children;
  }
}

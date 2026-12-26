import { Component, type ReactNode } from 'react';

/**
 * Keeps a fault to the part of the page it is in. Without this, React clears the whole page, the score too.
 * It is a class because React has no hook for this.
 */
export class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });

  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <p className="panel error" role="alert">
        This part of the page has stopped working. <button type="button" className="link" onClick={() => this.setState({ broken: false })}>Try again</button>
      </p>
    );
  }
}

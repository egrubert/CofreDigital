import { Component, type ErrorInfo, type ReactNode } from 'react';
import { extractFriendlyFirestoreMessage } from '../lib/firebase';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: extractFriendlyFirestoreMessage(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Erro capturado pela ErrorBoundary:', error, info);
  }

  handleReload = () => {
    this.setState({ hasError: false, message: '' });
    window.location.assign('/');
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f5f5f5] flex items-center justify-center px-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-8 text-center">
            <h1 className="text-xl font-bold text-[#2c3e50] mb-3">
              Algo inesperado aconteceu
            </h1>
            <p className="text-sm text-slate-600 mb-6">{this.state.message}</p>
            <button
              type="button"
              onClick={this.handleReload}
              className="px-5 py-2.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-sm font-semibold rounded-md transition-colors cursor-pointer"
            >
              Voltar para o início
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export type SimplificationLevel = 'simple' | 'very_simple';
export type SummaryFormat = 'key_points' | 'paragraph';

export interface AIStatus {
  ollama_connected: boolean;
  required_model: string;
  model_available: boolean;
  message: string;
}

export interface AIErrorBody {
  error?: { code?: string; message?: string };
  detail?: string;
}

export type AIStreamEvent = {
  event?: 'progress' | 'chunk' | 'unit' | 'done';
  index?: number;
  message?: string;
  response?: string;
  done?: boolean;
  done_reason?: string;
  error?: { code?: string; message?: string };
};

export type AIProxyMessage =
  | { type: 'simplify'; requestId: string; text: string; level: SimplificationLevel }
  | { type: 'summarize'; requestId: string; text: string; format: SummaryFormat; progressive?: boolean }
  | { type: 'cancel'; requestId: string };

export type AIProxyEvent =
  | { type: 'state'; requestId: string; state: 'checking' | 'generating' }
  | { type: 'chunk'; requestId: string; text: string }
  | { type: 'progress'; requestId: string; message: string }
  | { type: 'unit'; requestId: string; index: number; text: string }
  | { type: 'done'; requestId: string }
  | { type: 'cancelled'; requestId: string }
  | { type: 'error'; requestId: string; message: string };

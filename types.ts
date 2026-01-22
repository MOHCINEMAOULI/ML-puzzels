
export type Language = 'en' | 'ar';
export type Category = 'riddles' | 'capitals';
export type GameMode = 'local' | 'remote';

export interface Player {
  id: string | number;
  name: string;
  score: number;
  isHost?: boolean;
}

export interface Question {
  text: string;
  options?: string[];
  answer: string;
}

export enum GameStatus {
  START = 'START',
  MODE_SELECT = 'MODE_SELECT',
  SETUP = 'SETUP',
  REMOTE_LOBBY = 'REMOTE_LOBBY',
  PLAYING = 'PLAYING',
  RESULT = 'RESULT',
  SUMMARY = 'SUMMARY'
}

export interface GameState {
  status: GameStatus;
  mode: GameMode;
  language: Language;
  category: Category;
  players: Player[];
  currentPlayerIndex: number;
  currentQuestionIndex: number;
  questions: Question[];
  timer: number;
  totalRounds: number;
  roomCode?: string;
}

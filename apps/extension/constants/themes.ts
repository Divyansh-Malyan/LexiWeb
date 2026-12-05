import type { ReadingTheme } from '../types/preferences';

interface ThemeColors {
  background: string;
  text: string;
  link: string;
}

export const THEME_COLORS: Record<
  Exclude<ReadingTheme, 'original'>,
  ThemeColors
> = {
  light: {
    background: '#ffffff',
    text: '#222222',
    link: '#174ea6',
  },

  dark: {
    background: '#202124',
    text: '#e8eaed',
    link: '#a8c7fa',
  },

  cream: {
    background: '#f5ecd8',
    text: '#29352e',
    link: '#245b4a',
  },

  blue: {
    background: '#e1edf7',
    text: '#243746',
    link: '#174ea6',
  },

  green: {
    background: '#e2eddf',
    text: '#263d32',
    link: '#20583d',
  },
};
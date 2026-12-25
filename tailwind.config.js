/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        obsidian: 'rgb(var(--rgb-obsidian) / <alpha-value>)',
        panel: 'rgb(var(--rgb-panel) / <alpha-value>)',
        elevated: 'rgb(var(--rgb-elevated) / <alpha-value>)',
        hairline: 'rgb(var(--rgb-hairline) / var(--alpha-hairline))',
        ink: {
          primary: 'rgb(var(--rgb-ink-primary) / <alpha-value>)',
          secondary: 'rgb(var(--rgb-ink-secondary) / <alpha-value>)',
          muted: 'rgb(var(--rgb-ink-muted) / <alpha-value>)',
        },
        teal: {
          DEFAULT: 'rgb(var(--rgb-accent-teal) / <alpha-value>)',
          300: '#5eead4',
          400: '#2dd4bf',
          500: '#14b8a6',
          600: '#0d9488',
        },
        amber: {
          DEFAULT: 'rgb(var(--rgb-accent-amber) / <alpha-value>)',
          400: '#fbbf24',
          500: '#f59e0b',
        },
        violet: {
          DEFAULT: 'rgb(var(--rgb-accent-violet) / <alpha-value>)',
          400: '#a78bfa',
          500: '#8b5cf6',
        },
        sky: {
          DEFAULT: 'rgb(var(--rgb-accent-sky) / <alpha-value>)',
          400: '#38bdf8',
          500: '#0ea5e9',
        },
        slate: {
          950: '#07090d',
          900: '#0d121a',
          800: '#131a26',
          700: '#243044',
        },
      },
      fontFamily: {
        display: ['Outfit', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'Menlo', 'Monaco', 'monospace'],
      },
      boxShadow: {
        panel: 'var(--shadow-panel)',
        'glow-teal': 'var(--shadow-glow-teal)',
        'glow-amber': 'var(--shadow-glow-amber)',
        'glow-violet': 'var(--shadow-glow-violet)',
      },
      borderRadius: {
        panel: '14px',
      },
    },
  },
  plugins: [],
};

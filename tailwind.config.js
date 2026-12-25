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
        obsidian: '#07090d',
        panel: '#0d121a',
        elevated: '#131a26',
        hairline: 'rgba(148, 163, 184, 0.14)',
        teal: {
          DEFAULT: '#2dd4bf',
          300: '#5eead4',
          400: '#2dd4bf',
          500: '#14b8a6',
          600: '#0d9488',
        },
        amber: {
          DEFAULT: '#f59e0b',
          400: '#fbbf24',
          500: '#f59e0b',
        },
        violet: {
          DEFAULT: '#8b5cf6',
          400: '#a78bfa',
          500: '#8b5cf6',
        },
        sky: {
          DEFAULT: '#38bdf8',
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
        panel: '0 18px 48px -20px rgba(0, 0, 0, 0.72)',
        'glow-teal': '0 0 42px -12px rgba(45, 212, 191, 0.28)',
        'glow-amber': '0 0 36px -12px rgba(245, 158, 11, 0.24)',
        'glow-violet': '0 0 42px -12px rgba(139, 92, 246, 0.28)',
      },
      borderRadius: {
        panel: '14px',
      },
    },
  },
  plugins: [],
};

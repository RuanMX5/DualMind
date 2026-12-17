/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Superficies de la app (oscuro neutro con un toque frío).
        ink: {
          950: '#0c0c0e',
          925: '#0f0f12',
          900: '#121216',
          850: '#17171c',
          800: '#1c1c22',
          750: '#22222a',
          700: '#2b2b34',
          600: '#3b3b46',
          500: '#5c5c69',
          400: '#8c8c99',
          300: '#b5b5c0',
          200: '#d7d7de',
          100: '#ededf2',
        },
        claude: { DEFAULT: '#D97757', soft: '#E89A80', deep: '#B85C3E' },
        deepseek: { DEFAULT: '#4D6BFE', soft: '#8198FF', deep: '#3550D6' },
      },
      fontFamily: {
        sans: ['"Segoe UI Variable Text"', '"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Segoe UI Variable Display"', '"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Code"', '"Cascadia Mono"', '"JetBrains Mono"', 'Consolas', 'monospace'],
      },
      boxShadow: {
        composer: '0 10px 40px -12px rgba(0,0,0,0.65), 0 0 0 1px rgba(255,255,255,0.07)',
        pop: '0 16px 48px -12px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.08)',
      },
      keyframes: {
        'fade-in': { from: { opacity: 0 }, to: { opacity: 1 } },
        'slide-up': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'translateY(0)' } },
        'scale-in': { from: { opacity: 0, transform: 'scale(0.97)' }, to: { opacity: 1, transform: 'scale(1)' } },
        shimmer: { '0%': { backgroundPosition: '200% 0' }, '100%': { backgroundPosition: '-200% 0' } },
        blink: { '0%, 100%': { opacity: 0.25 }, '50%': { opacity: 1 } },
      },
      animation: {
        'fade-in': 'fade-in 150ms ease-out',
        'slide-up': 'slide-up 200ms ease-out',
        'scale-in': 'scale-in 160ms ease-out',
        shimmer: 'shimmer 2.2s linear infinite',
        blink: 'blink 1.2s ease-in-out infinite',
      },
    },
  },
  plugins: [require('@tailwindcss/typography')],
};

/** @type {import('tailwindcss').Config} */

// "Hypergrowth" identity — one palette for the site and the game.
// Neutral greys are re-tinted towards the indigo night background and the
// accent families are mapped to the game's mechanics, so every existing
// utility class (zinc-*, cyan-*, emerald-*…) follows the identity.
const ink = { 50: "#F4F2FF", 100: "#E7E4FB", 200: "#CCC7F0", 300: "#A9A2DC", 400: "#8178C2", 500: "#6158A6", 600: "#4A4289", 700: "#37316D", 800: "#282357", 900: "#1D1A46", 950: "#14123B" };
const launch = { 50: "#FFFBEA", 100: "#FFF3C4", 200: "#FFE88A", 300: "#FFDB5C", 400: "#FFD23F", 500: "#F5B915", 600: "#D99206", 700: "#B46A08", 800: "#92530E", 900: "#78440F", 950: "#452303" };
const signal = { 50: "#FFF0F5", 100: "#FFDCE7", 200: "#FFB8CF", 300: "#FF8FB1", 400: "#FF6E9A", 500: "#FF4F85", 600: "#E8336C", 700: "#C21F55", 800: "#9C1A47", 900: "#7D183D", 950: "#4A0920" };
const mint = { 50: "#EAFFF6", 100: "#C9FBE7", 200: "#97F4D2", 300: "#5EEAB9", 400: "#34DFA2", 500: "#17C489", 600: "#0E9F70", 700: "#0F7E5B", 800: "#11644A", 900: "#10523F", 950: "#032E22" };
const ultraviolet = { 50: "#F5F1FF", 100: "#ECE5FF", 200: "#DACEFF", 300: "#BFA8FF", 400: "#A285FF", 500: "#8B63FF", 600: "#7744F5", 700: "#6533D9", 800: "#532BB1", 900: "#45278F", 950: "#2A1661" };

module.exports = {
    darkMode: ["class"],
    content: [
    "./src/**/*.{js,jsx,ts,tsx}",
    "./public/index.html"
  ],
  theme: {
  	extend: {
  		borderRadius: {
  			lg: 'var(--radius)',
  			md: 'calc(var(--radius) - 2px)',
  			sm: 'calc(var(--radius) - 4px)'
  		},
  		fontFamily: {
  			display: ['"Bricolage Grotesque Variable"', '"Bricolage Grotesque"', 'system-ui', 'sans-serif'],
  			sans: ['"Figtree Variable"', 'Figtree', 'system-ui', 'sans-serif'],
  		},
  		colors: {
  			ink, launch, signal, mint, ultraviolet,
  			zinc: ink, slate: ink, gray: ink, neutral: ink,
  			cyan: signal, sky: signal,
  			emerald: mint, green: mint, teal: mint,
  			fuchsia: ultraviolet, violet: ultraviolet, purple: ultraviolet,
  			yellow: launch, amber: launch,
  			click: 'hsl(var(--click))',
  			passive: 'hsl(var(--passive))',
  			prestige: 'hsl(var(--prestige))',
  			background: 'hsl(var(--background))',
  			foreground: 'hsl(var(--foreground))',
  			card: {
  				DEFAULT: 'hsl(var(--card))',
  				foreground: 'hsl(var(--card-foreground))'
  			},
  			popover: {
  				DEFAULT: 'hsl(var(--popover))',
  				foreground: 'hsl(var(--popover-foreground))'
  			},
  			primary: {
  				DEFAULT: 'hsl(var(--primary))',
  				foreground: 'hsl(var(--primary-foreground))'
  			},
  			secondary: {
  				DEFAULT: 'hsl(var(--secondary))',
  				foreground: 'hsl(var(--secondary-foreground))'
  			},
  			muted: {
  				DEFAULT: 'hsl(var(--muted))',
  				foreground: 'hsl(var(--muted-foreground))'
  			},
  			accent: {
  				DEFAULT: 'hsl(var(--accent))',
  				foreground: 'hsl(var(--accent-foreground))'
  			},
  			destructive: {
  				DEFAULT: 'hsl(var(--destructive))',
  				foreground: 'hsl(var(--destructive-foreground))'
  			},
  			border: 'hsl(var(--border))',
  			input: 'hsl(var(--input))',
  			ring: 'hsl(var(--ring))',
  			chart: {
  				'1': 'hsl(var(--chart-1))',
  				'2': 'hsl(var(--chart-2))',
  				'3': 'hsl(var(--chart-3))',
  				'4': 'hsl(var(--chart-4))',
  				'5': 'hsl(var(--chart-5))'
  			}
  		},
  		keyframes: {
  			'accordion-down': {
  				from: {
  					height: '0'
  				},
  				to: {
  					height: 'var(--radix-accordion-content-height)'
  				}
  			},
  			'accordion-up': {
  				from: {
  					height: 'var(--radix-accordion-content-height)'
  				},
  				to: {
  					height: '0'
  				}
  			}
  		},
  		animation: {
  			'accordion-down': 'accordion-down 0.2s ease-out',
  			'accordion-up': 'accordion-up 0.2s ease-out'
  		}
  	}
  },
  plugins: [require("tailwindcss-animate")],
};
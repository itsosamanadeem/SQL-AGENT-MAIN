export default {
    darkMode: "class",
    content: ["./index.html", "./src/**/*.{ts,tsx}"],
    theme: {
        extend: {
            fontFamily: {
                sans: ["Inter", "ui-sans-serif", "system-ui", "Segoe UI", "sans-serif"]
            },
            boxShadow: {
                soft: "0 18px 45px rgba(15, 23, 42, 0.08)",
                panel: "0 1px 2px rgba(15, 23, 42, 0.04), 0 16px 42px rgba(15, 23, 42, 0.08)"
            },
            animation: {
                "fade-in": "fadeIn 180ms ease-out",
                "bubble-in": "bubbleIn 220ms ease-out"
            },
            keyframes: {
                fadeIn: {
                    "0%": { opacity: "0" },
                    "100%": { opacity: "1" }
                },
                bubbleIn: {
                    "0%": { opacity: "0", transform: "translateY(8px) scale(0.985)" },
                    "100%": { opacity: "1", transform: "translateY(0) scale(1)" }
                }
            }
        }
    },
    plugins: []
};

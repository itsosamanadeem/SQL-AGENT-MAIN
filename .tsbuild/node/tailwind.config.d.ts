declare const _default: {
    darkMode: "class";
    content: string[];
    theme: {
        extend: {
            fontFamily: {
                sans: [string, string, string, string, string];
            };
            boxShadow: {
                soft: string;
                panel: string;
            };
            animation: {
                "fade-in": string;
                "bubble-in": string;
            };
            keyframes: {
                fadeIn: {
                    "0%": {
                        opacity: string;
                    };
                    "100%": {
                        opacity: string;
                    };
                };
                bubbleIn: {
                    "0%": {
                        opacity: string;
                        transform: string;
                    };
                    "100%": {
                        opacity: string;
                        transform: string;
                    };
                };
            };
        };
    };
    plugins: any[];
};
export default _default;

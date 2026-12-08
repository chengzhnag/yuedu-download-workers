export default {
  darkMode: "class",
  content: ["./public/index.html", "./public/app.jsx"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#f0f3ed",
          100: "#e1e8dc",
          500: "#718566",
          600: "#52634b",
          700: "#44543e",
          fg: "#dce4d6"
        },
        canvas: "#f5f4ef",
        surface: "#fffefa",
        elevated: "#eeede6"
      }
    }
  },
  plugins: []
};

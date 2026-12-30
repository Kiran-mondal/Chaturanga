// Tailwind CSS build for the static site.
// Rebuild after changing classes in index.html or script.js:
//   npx tailwindcss -c tailwind.config.js -i tailwind.input.css -o tailwind.css --minify
module.exports = {
  content: ["./index.html", "./script.js"],
  theme: { extend: {} },
  plugins: [],
};

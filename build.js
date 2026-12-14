// Собирает dist/index.html: один файл со стилями и скриптами внутри. Запуск: node build.js
const fs = require('fs');
const path = require('path');
const src = p => fs.readFileSync(path.join(__dirname, 'src', p), 'utf8');
let html = src('index.html');
html = html.replace('<link rel="stylesheet" href="styles.css">', () => '<style>\n' + src('styles.css') + '\n</style>');
html = html.replace('<script src="engine.js"></script>', () => '<script>\n' + src('engine.js') + '\n</script>');
html = html.replace('<script src="app.js"></script>', () => '<script>\n' + src('app.js') + '\n</script>');
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'index.html'), html);
console.log('dist/index.html', Math.round(html.length / 1024) + ' KB');

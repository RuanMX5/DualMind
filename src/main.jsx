// Entry point de React. Monta App en #root.
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';
// Tema de highlight.js para bloques de código (colores tipo GitHub Dark).
import 'highlight.js/styles/github-dark.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

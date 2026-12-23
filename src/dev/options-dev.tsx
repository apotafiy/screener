// Dev-only entry: install the chrome.* stub before the app renders.
import './chrome-stub';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from '../options/App';

const root = ReactDOM.createRoot(document.getElementById('app')!);
root.render(<App />);

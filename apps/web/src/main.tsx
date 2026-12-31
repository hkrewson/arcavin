import React from 'react';
import { migratePreferences } from './migratePreferences';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './styles.css';

migratePreferences();
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);

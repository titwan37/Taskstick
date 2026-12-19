// src/main.ts
import { enableProdMode } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { MainAppComponent } from './app/main-app.component';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideMonacoEditor } from 'ngx-monaco-editor-v2';
import { routes } from './app/app.routes';

// Bootstrap logic
bootstrapApplication(MainAppComponent, {
    providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideMonacoEditor({
            baseUrl: 'assets/monaco/min/vs'
        })
    ]
}).then(() => {
    // Register offline-first Service Worker when supported in production/browser environments
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator && !window.location.hostname.includes('localhost') && !window.location.hostname.includes('127.0.0.1')) {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
}).catch(err => console.error(err));

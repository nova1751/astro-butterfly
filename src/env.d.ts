/// <reference types="astro/client" />

// Untyped browser libraries (loaded on demand)
declare module 'twikoo';
declare module 'aplayer';

// Build-time CSS icon masks (astro.config.mjs)
declare module 'virtual:icons-shell.css';
declare module 'virtual:icons-content.css';

// Build-time feature flag (astro.config.mjs)
declare const __HAS_MERMAID__: boolean;

import { createApp } from 'vue';
import App from './App.vue';
import '../room.css';
import './manage/studio.css';

createApp(App).mount('#app');
// The WebGL engine owns the canvas and the spatial DOM after Vue mounts.
await import('../room.js');

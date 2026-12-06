
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import router from './router';

// Aplicar el tema antes de montar Vue para evitar el flash inicial.
const savedTheme = localStorage.getItem('theme');
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

document.documentElement.classList.toggle(
  'dark',
  savedTheme ? savedTheme === 'dark' : prefersDark,
);

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount('#app');

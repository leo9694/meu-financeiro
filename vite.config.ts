import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import {VitePWA} from 'vite-plugin-pwa';
export default defineConfig({
  plugins:[react(),tailwind(),VitePWA({
    registerType:'autoUpdate',
    includeAssets:['icon.svg'],
    manifest:{
      name:'Zod',short_name:'Zod',lang:'pt-BR',description:'Organize suas finanças pessoais',
      start_url:'/',display:'standalone',theme_color:'#f4f7f5',background_color:'#f4f7f5',
      icons:[
        {src:'/icon-192.png',sizes:'192x192',type:'image/png'},
        {src:'/icon-512.png',sizes:'512x512',type:'image/png'},
        {src:'/icon-maskable.png',sizes:'512x512',type:'image/png',purpose:'maskable'}
      ],
      share_target:{
        action:'/compartilhar',method:'POST',enctype:'multipart/form-data',
        params:{title:'title',text:'text',url:'url',files:[{name:'files',accept:['*/*']}]}
      }
    },
    workbox:{
      navigateFallbackDenylist:[/^\/api\//,/[?&]zod-refresh=/],
      globPatterns:['**/*.{js,css,html,png,svg,woff2}'],
      importScripts:['push.js','share-target.js']
    }
  })],
  server:{port:5173,strictPort:true,proxy:{'/api':'http://127.0.0.1:3001'}}
});

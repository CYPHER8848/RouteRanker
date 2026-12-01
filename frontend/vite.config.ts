import {defineConfig,loadEnv} from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(({mode})=>{
 const env=loadEnv(mode,'.','ROUTER_');
 return {
  plugins:[react()],
  server:{port:5174,strictPort:true,proxy:{'/api':env.ROUTER_API_URL||'http://127.0.0.1:8001'}},
  build:{rollupOptions:{output:{manualChunks(id){
   if(id.includes('node_modules')&&/[/\\](recharts|recharts-scale|d3-[^/\\]+|victory-vendor)[/\\]/.test(id))return 'charts';
   if(id.includes('node_modules')&&/[/\\](react|react-dom|scheduler)[/\\]/.test(id))return 'react';
  }}}},
 };
});

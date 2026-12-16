import {Component,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {App} from './app';
import {Brand,Button} from './ui';
import './style.css';

window.addEventListener('vite:preloadError',event=>{
  const key='finance_last_update_reload';
  if(!navigator.onLine||Date.now()-Number(sessionStorage.getItem(key))<10000)return;
  event.preventDefault();
  sessionStorage.setItem(key,String(Date.now()));
  window.location.reload();
});

class AppBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(this.state.failed)return <main className="offline-screen"><Brand/><p>Não foi possível carregar esta tela.</p><Button onClick={()=>window.location.reload()}>Recarregar aplicativo</Button></main>;
    return this.props.children;
  }
}
createRoot(document.getElementById('root')!).render(<AppBoundary><App/></AppBoundary>);

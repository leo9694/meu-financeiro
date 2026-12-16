import {AreaChart,Area,Bar,BarChart,CartesianGrid,Cell,Line,LineChart,Pie,PieChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import {money,type Row} from './api';
const palette=['#15936b','#5aab90','#87bea9','#aacabb','#cbdcd4'];
const tick=(value:string)=>value.length===7?value.slice(5,7)+'/'+value.slice(2,4):value.slice(8)+'/'+value.slice(5,7);
const format=(value:unknown)=>money(Number(value));
const axisFormat=(value:number)=>'R$ '+(value/100).toLocaleString('pt-BR',{notation:'compact'});
const tip={background:'var(--surface)',border:'1px solid var(--line)',borderRadius:11,color:'var(--ink)'};
export function CashChart({data,mode='flow'}:{data:Row[];mode?:'flow'|'balance'|'expenses'|'projection'}){
  return <div className="chart-space" aria-label="Gráfico interativo financeiro">
    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
      {mode==='flow'?<AreaChart data={data} margin={{top:14,right:8,left:-8,bottom:0}}>
        <defs><linearGradient id="flowIncome" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1da37b" stopOpacity={.24}/><stop offset="100%" stopColor="#1da37b" stopOpacity={.02}/></linearGradient></defs>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 5"/>
        <XAxis dataKey="date" tickFormatter={tick} minTickGap={25} tickLine={false} axisLine={false} tickMargin={10} fontSize={11}/>
        <YAxis tickFormatter={axisFormat} width={65} tickLine={false} axisLine={false} fontSize={11} allowDecimals={false}/>
        <Tooltip formatter={format} labelFormatter={value=>tick(String(value))} contentStyle={tip}/>
        <Area type="monotone" dataKey="income" name="Receitas" stroke="#199873" fill="url(#flowIncome)" strokeWidth={2.5}/>
        <Area type="monotone" dataKey="expenses" name="Despesas" stroke="#dc826f" fill="transparent" strokeWidth={2} strokeDasharray="5 4"/>
      </AreaChart>:mode==='balance'?<LineChart data={data} margin={{top:14,right:8,left:-8,bottom:0}}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 5"/>
        <XAxis dataKey="date" tickFormatter={tick} minTickGap={25} tickLine={false} axisLine={false} tickMargin={10} fontSize={11}/>
        <YAxis tickFormatter={axisFormat} width={65} tickLine={false} axisLine={false} fontSize={11}/>
        <Tooltip formatter={format} contentStyle={tip}/><Line type="monotone" dataKey="balance" name="Patrimônio líquido" stroke="#199873" strokeWidth={2.5} dot={false}/>
      </LineChart>:<BarChart data={data} margin={{top:14,right:8,left:-8,bottom:0}}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 5"/>
        <XAxis dataKey="date" tickFormatter={tick} minTickGap={25} tickLine={false} axisLine={false} tickMargin={10} fontSize={11}/>
        <YAxis tickFormatter={axisFormat} width={65} tickLine={false} axisLine={false} fontSize={11}/>
        <Tooltip formatter={format} contentStyle={tip}/><Bar dataKey={mode==='projection'?'amount':'expenses'} name={mode==='projection'?'Previsto':'Despesas'} radius={[5,5,0,0]} fill={mode==='projection'?'#5087bd':'#199873'} maxBarSize={38}/>
      </BarChart>}
    </ResponsiveContainer>
  </div>;
}
export function CategoryChart({data}:{data:Row[]}){
  const categories=data.filter(row=>row.value>0).slice(0,6);
  const total=categories.reduce((n,row)=>n+row.value,0);
  const series=total?categories:[{name:'Sem despesas',value:1}];
  return <div className="category-chart">
    <div className="donut"><ResponsiveContainer width="100%" height="100%" minWidth={0}><PieChart><Pie data={series} dataKey="value" nameKey="name" innerRadius="75%" outerRadius="96%" paddingAngle={total?4:0} stroke="none" startAngle={90} endAngle={-270}>{series.map((row,index)=><Cell key={row.name} fill={total?row.color||palette[index%palette.length]:'var(--line)'}/>)}</Pie>{total>0&&<Tooltip formatter={format} contentStyle={tip}/>}</PieChart></ResponsiveContainer><div className="donut-label"><small>Total por categoria</small><strong>{money(total)}</strong></div></div>
    {categories.length?<div className="legend">{categories.map((row,i)=><div key={row.name}><i style={{background:row.color||palette[i%palette.length]}}/><span>{row.name}</span><strong>{money(row.value)}</strong></div>)}</div>:<p className="muted category-empty">As categorias aparecem após a primeira despesa.</p>}
  </div>;
}

import {normalize} from './db';

const groceryNames=new Set(['supermercado','supermercados','mercado','mercado beneficio','compras de mercado','mercearia','groceries','grocery','grocery stores']);

export function foodCategory(name:string|null|undefined){
  const key=normalize(name??'');
  if(groceryNames.has(key))return 'Supermercado';
  if(['restaurant','restaurants','restaurante','restaurantes'].includes(key))return 'Restaurantes';
  if(['alimentacao','food','food and drink','food and drinks'].includes(key))return 'Alimentação';
  return null;
}

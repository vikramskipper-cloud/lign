import {Button as BaseButton,type ButtonProps} from '@/ui/button'
export function Button({variant='primary',style,...props}:ButtonProps){
 const primary=variant==='primary'
 return <BaseButton {...props} variant={variant} style={{borderRadius:'var(--radius-pill)',border:primary?'1px solid var(--deep)':'1px solid var(--line)',background:primary?'var(--deep)':'var(--white)',color:primary?'var(--white)':'var(--text-2)',...style}}/>
}

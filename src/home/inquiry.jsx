import {createRoot} from 'react-dom/client'
import ServiceInquiry from '../ServiceInquiry.jsx'

const dialog=document.querySelector('#inquiry')
const content=document.querySelector('#inquiryBody')
const mount=document.querySelector('#inquiryForm')
const root=createRoot(mount)
document.querySelector('#leaveInquiry').onclick=()=>dialog.close()

// Reuse the public website's actual submission lifecycle, validation and receipts.
// Only service names from the public catalogue can populate this form.
export function openInquiry(names=[]){
 const service=names.join(', ')
 const long=service.length>100
 const description=long?'Vybrané práce\n'+names.join('\n')+'\n\n':''
 if(description.length>1400){
  root.render(<p role="alert">Výběr je příliš dlouhý. Vraťte se do ceníku a vyberte méně prací nebo <a href="/poptavka">napište vlastní poptávku</a>.</p>)
 }else if(!mount.querySelector('[aria-busy="true"]')){
  root.render(<ServiceInquiry key={service} embedded initialService={long?'Práce podle přiloženého seznamu':service} initialDescription={description}/>)
 }
 if(!dialog.open)dialog.showModal()
 content.scrollTop=0
 content.focus({preventScroll:true})
}
dialog.addEventListener('close',()=>{
 if(!mount.querySelector('[aria-busy="true"]'))root.render(null)
})

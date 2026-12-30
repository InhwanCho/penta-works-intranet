"use client";

import {useCallback,useId,useLayoutEffect,useRef,useState,type Dispatch,type SetStateAction} from "react";
import {useOfficePathname} from "./office-tab-context";

// Keep actual records in React memory. History holds only opaque entry IDs.
type Step={path:string;owner:string;values:Record<string,string>};
function current():Step|undefined {
  const step=history.state?.accountingStep;
  return step?.path===location.pathname?step:undefined;
}

export function useAccountingStep<T>(initial:T,mode:"layer"|"tab"|readonly T[]="layer"):[T,Dispatch<SetStateAction<T>>]{
  const path=useOfficePathname();
  const owner=useId();
  const [value,render]=useState(initial);
  const first=useRef(initial);
  const live=useRef(initial);
  const entries=useRef(new Map<string,T>());
  const set=useCallback<Dispatch<SetStateAction<T>>>((action)=>{
    const old=live.current;
    const next=typeof action==="function"?(action as (v:T)=>T)(old):action;
    if(Object.is(old,next))return;
    live.current=next;
    render(next);
    if(path!==location.pathname)return;
    const step=current();
    if(typeof mode!=="string"&&step?.owner===owner){
      // A wizard can return to its start or to the previous step.
      const delta=mode.indexOf(next)-mode.indexOf(old);
      if(delta<0){history.go(delta);return;}
    }
    if(mode==="layer"&&Object.is(next,first.current)){
      if(step?.owner===owner)history.back();
      return;
    }
    // Edits inside a layer update its snapshot, without creating a step per keystroke.
    const token=step?.values[owner];
    if(mode==="layer"&&token&&entries.current.has(token)){
      entries.current.set(token,next);
      return;
    }
    const id=crypto.randomUUID();
    entries.current.set(id,next);
    const values={...step?.values,[owner]:id};
    const accountingStep:Step={path,owner,values};
    history.pushState({accountingStep},"",location.href);
  },[mode,owner,path]);

  useLayoutEffect(()=>{
    function restore(){
      if(path!==location.pathname||entries.current.size===0)return;
      const id=current()?.values[owner];
      const next=id&&entries.current.has(id)?entries.current.get(id)!:first.current;
      live.current=next;
      render(next);
    }
    window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  },[owner,path]);
  return [value,set];
}

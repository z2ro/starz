import {createContext} from 'react';
import {ApiError} from '../api/client';
export type Account={username:string;empire_id?:string;extinction_notice_at?:number|null;has_recovery_code?:boolean};
/** What the game knows of the account in use, and the way to the page that makes a new recovery code. */
export const SessionContext=createContext<{account?:Account;askCode:()=>void}>({askCode:()=>undefined});

// The server refuses these fields with a 422, whose text says nothing to a player.
const long=(text:string)=>[...text].length;
export const nameProblem=(name:string)=>/^[a-zA-Z][a-zA-Z0-9_]{2,23}$/.test(name)?'':'O nome tem 3 a 24 letras sem acento, números ou _, e começa por letra.';
export const passwordProblem=(password:string)=>long(password)<12?'A senha precisa ter pelo menos 12 caracteres.':long(password)>128?'A senha pode ter no máximo 128 caracteres.':'';
export const codeProblem=(code:string)=>!code.trim()?'Digite o código de recuperação.':long(code)>128?'O código é longo demais: são sete grupos de quatro caracteres.':'';
/** A request without an answer, or with a failure of the server or of what stands before it, may have been accepted: `lost` says what to do then. */
export const failure=(error:unknown,lost:string)=>error instanceof ApiError&&error.status<500?error.message:`O servidor não respondeu. ${lost}`;

// Only the choice to close the reminder is stored, never a code or a password.
const reminderKey=(account:Account)=>`starz.recovery-reminder.v1.${account.empire_id}`;
export function reminderClosed(account:Account){try{return localStorage.getItem(reminderKey(account))!==null;}catch{return false;}}
export function closeReminder(account:Account){try{localStorage.setItem(reminderKey(account),'closed');}catch{/* Without storage it closes until the first screen opens again. */}}
/** A login brings the reminder back: the administrator may have ended the code. */
export function reopenReminder(account:Account){try{localStorage.removeItem(reminderKey(account));}catch{/* Nothing was stored. */}}

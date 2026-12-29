"use client";

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { loginAction } from './actions';

export default function LoginForm() {
  const [error, submit, loading] = useActionState(loginAction, "");
  return (
    <form action={submit} className='space-y-4'>
      <div>
        <label htmlFor="username" className='block text-sm font-medium text-gray-700 mb-1'>Имя пользователя</label>
        <input
          type='text'
          name="username" id="username" autoComplete="username"
          required
          className='w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'
        />
      </div>
      <div>
        <label htmlFor="password" className='block text-sm font-medium text-gray-700 mb-1'>Пароль</label>
        <input
          type='password'
          name="password" id="password" autoComplete="current-password"
          required
          className='w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500'
        />
      </div>
      {error && <p role="alert" className='text-red-600 text-sm'>{error}</p>}
      <Button type='submit' disabled={loading} className='w-full'>
        {loading ? 'Загрузка...' : 'Войти'}
      </Button>
    </form>
  );
}
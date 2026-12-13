import basicA4 from '../../../assets/book-covers/basic-a4.webp?inline'
import songting from '../../../assets/book-covers/songting-book.webp?inline'
import neat from '../../../assets/book-covers/neat-book.webp?inline'
import wonderous from '../../../assets/book-covers/wonderous-book.webp?inline'
import bookly from '../../../assets/book-covers/bookly-modern.webp?inline'
import tufte from '../../../assets/book-covers/tufte-book.webp?inline'
import memoir from '../../../assets/book-covers/memoir-verse.webp?inline'
import ieee from '../../../assets/book-covers/charged-ieee.webp?inline'
import type { BookTemplateId } from './types'

export const BOOK_COVER_BACKGROUNDS: Record<BookTemplateId, string> = {
  'basic-a4': basicA4,
  'songting-book': songting,
  'neat-book': neat,
  'wonderous-book': wonderous,
  'bookly-modern': bookly,
  'tufte-book': tufte,
  'memoir-verse': memoir,
  'charged-ieee': ieee,
}

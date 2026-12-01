export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          consent_at: string | null
          consent_version: string | null
          created_at: string
          locale: string
          timezone: string
          user_id: string
        }
        Insert: {
          consent_at?: string | null
          consent_version?: string | null
          created_at?: string
          locale?: string
          timezone?: string
          user_id: string
        }
        Update: {
          consent_at?: string | null
          consent_version?: string | null
          created_at?: string
          locale?: string
          timezone?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      has_consent: { Args: never; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      answers: {
        Row: {
          answer: NonNullable<Json>
          country: string
          fetched_at: string
          query: string
        }
        ComputedFields: never
        Insert: {
          answer: NonNullable<Json>
          country: string
          fetched_at?: string
          query: string
        }
        Update: {
          answer?: NonNullable<Json>
          country?: string
          fetched_at?: string
          query?: string
        }
        Relationships: []
      }
      counters: {
        Row: {
          expires_at: string
          key: string
          n: number
        }
        ComputedFields: never
        Insert: {
          expires_at: string
          key: string
          n: number
        }
        Update: {
          expires_at?: string
          key?: string
          n?: number
        }
        Relationships: []
      }
      report_runs: {
        Row: {
          created_at: string
          domains: string[]
          error: string | null
          id: number
          status: string
          user_id: string
          week: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          domains: string[]
          error?: string | null
          id?: never
          status: string
          user_id: string
          week: string
        }
        Update: {
          created_at?: string
          domains?: string[]
          error?: string | null
          id?: never
          status?: string
          user_id?: string
          week?: string
        }
        Relationships: []
      }
      searches: {
        Row: {
          answer_text: string | null
          brands: string[]
          citations: NonNullable<Json>
          country: string
          id: string
          ms: number | null
          named_you: boolean | null
          note: string | null
          pos: number
          present: boolean | null
          query: string
          round: number
          session_id: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          answer_text?: string | null
          brands?: string[]
          citations?: NonNullable<Json>
          country: string
          id: string
          ms?: number | null
          named_you?: boolean | null
          note?: string | null
          pos: number
          present?: boolean | null
          query: string
          round: number
          session_id: string
          status: string
          updated_at?: string
        }
        Update: {
          answer_text?: string | null
          brands?: string[]
          citations?: NonNullable<Json>
          country?: string
          id?: string
          ms?: number | null
          named_you?: boolean | null
          note?: string | null
          pos?: number
          present?: boolean | null
          query?: string
          round?: number
          session_id?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "searches_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "domain_history"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "searches_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      sessions: {
        Row: {
          advice: Json | null
          answered: number | null
          category: string | null
          company: string | null
          created_at: string
          domain: string
          error: string | null
          finished_at: string | null
          id: string
          leader: string | null
          phase: string
          profile: Json | null
          rank: number | null
          recommended: number | null
          report: Json | null
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          advice?: Json | null
          answered?: number | null
          category?: string | null
          company?: string | null
          created_at?: string
          domain: string
          error?: string | null
          finished_at?: string | null
          id: string
          leader?: string | null
          phase: string
          profile?: Json | null
          rank?: number | null
          recommended?: number | null
          report?: Json | null
          updated_at?: string
          url: string
        }
        Update: {
          advice?: Json | null
          answered?: number | null
          category?: string | null
          company?: string | null
          created_at?: string
          domain?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          leader?: string | null
          phase?: string
          profile?: Json | null
          rank?: number | null
          recommended?: number | null
          report?: Json | null
          updated_at?: string
          url?: string
        }
        Relationships: []
      }
      tracked: {
        Row: {
          created_at: string
          domain: string
          unsubscribe_token: string
          user_id: string
          weekly_email: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          domain: string
          unsubscribe_token?: string
          user_id?: string
          weekly_email?: boolean
        }
        Update: {
          created_at?: string
          domain?: string
          unsubscribe_token?: string
          user_id?: string
          weekly_email?: boolean
        }
        Relationships: []
      }
    }
    Views: {
      brand_index: {
        Row: {
          brand: string | null
          category: string | null
          markets_checked: number | null
          named_in: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      domain_history: {
        Row: {
          answered: number | null
          company: string | null
          created_at: string | null
          domain: string | null
          finished_at: string | null
          id: string | null
          leader: string | null
          rank: number | null
          recommended: number | null
        }
        ComputedFields: never
        Insert: {
          answered?: number | null
          company?: string | null
          created_at?: string | null
          domain?: string | null
          finished_at?: string | null
          id?: string | null
          leader?: string | null
          rank?: number | null
          recommended?: number | null
        }
        Update: {
          answered?: number | null
          company?: string | null
          created_at?: string | null
          domain?: string | null
          finished_at?: string | null
          id?: string | null
          leader?: string | null
          rank?: number | null
          recommended?: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      take: {
        Args: { key: string; max_uses: number; window_seconds: number }
        Returns: boolean
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

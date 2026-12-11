export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      conversations: {
        Row: {
          created_at: string
          document_ids: string[] | null
          id: string
          title: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          document_ids?: string[] | null
          id?: string
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          document_ids?: string[] | null
          id?: string
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      document_chunks: {
        Row: {
          chunk_index: number
          content: string
          created_at: string
          document_id: string
          embedding: string
          fts: unknown
          id: string
          metadata: NonNullable<Json>
          user_id: string
        }
        Insert: {
          chunk_index: number
          content: string
          created_at?: string
          document_id: string
          embedding: string
          fts?: never
          id?: string
          metadata?: NonNullable<Json>
          user_id: string
        }
        Update: {
          chunk_index?: number
          content: string
          created_at?: string
          document_id?: string
          embedding?: string
          fts?: never
          id?: string
          metadata?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "document_chunks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          chunk_count: number
          created_at: string
          error_message: string | null
          file_name: string
          file_path: string
          id: string
          indexing_total_chunks: number | null
          is_latest: boolean
          mime_type: string
          size_bytes: number
          status: string
          superseded_at: string | null
          superseded_by: string | null
          title: string
          updated_at: string
          user_id: string
          version_group_id: string
          version_number: number
        }
        Insert: {
          chunk_count?: number
          created_at?: string
          error_message?: string | null
          file_name: string
          file_path: string
          id?: string
          indexing_total_chunks?: number | null
          is_latest?: boolean
          mime_type: string
          size_bytes: number
          status?: string
          superseded_at?: string | null
          superseded_by?: string | null
          title: string
          updated_at?: string
          user_id: string
          version_group_id?: string
          version_number?: number
        }
        Update: {
          chunk_count?: number
          created_at?: string
          error_message?: string | null
          file_name?: string
          file_path?: string
          id?: string
          indexing_total_chunks?: number | null
          is_latest?: boolean
          mime_type?: string
          size_bytes?: number
          status?: string
          superseded_at?: string | null
          superseded_by?: string | null
          title?: string
          updated_at?: string
          user_id?: string
          version_group_id?: string
          version_number?: number
        }
        Relationships: []
      }
      messages: {
        Row: {
          citations: NonNullable<Json>
          content: string
          conversation_id: string
          created_at: string
          id: string
          role: string
          user_id: string
        }
        Insert: {
          citations?: NonNullable<Json>
          content: string
          conversation_id: string
          created_at?: string
          id?: string
          role: string
          user_id: string
        }
        Update: {
          citations?: NonNullable<Json>
          content?: string
          conversation_id?: string
          created_at?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      discard_document_indexing: {
        Args: { p_id: string; p_token: string; p_file_removed: boolean }
        Returns: boolean
      }
      claim_document_indexing: {
        Args: { p_lease_token: string }
        Returns: { document_id: string; user_id: string; snapshot_hash: string | null; discard_requested: boolean }[]
      }
      checkpoint_document_indexing: {
        Args: {
          p_id: string
          p_token: string
          p_total: number
          p_hash: string
          p_start: number
          p_chunks: Json
        }
        Returns: boolean
      }
      defer_document_indexing: {
        Args: { p_id: string; p_token: string; p_retry: boolean; p_message: string }
        Returns: undefined
      }
      match_document_chunks: {
        Args: {
          filter_document_ids?: string[]
          full_text_weight?: number
          match_count?: number
          query_embedding: string
          query_text: string
          rrf_k?: number
          semantic_weight?: number
          similarity_threshold?: number
        }
        Returns: {
          chunk_index: number
          content: string
          document_id: string
          document_title: string
          id: string
          metadata: Json
          score: number
          similarity: number
        }[]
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

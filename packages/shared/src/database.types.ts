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
          version_number: number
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
          version_number: number
        }
        Update: {
          chunk_index?: number
          content?: string
          created_at?: string
          document_id?: string
          embedding?: string
          fts?: never
          id?: string
          metadata?: NonNullable<Json>
          version_number?: number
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
      document_indexing_jobs: {
        Row: {
          document_id: string
          queue_message_id: number
          file_path: string
          file_name: string
          title: string
          mime_type: string
          size_bytes: number
          lease_token: string | null
          lease_until: string | null
          snapshot_hash: string | null
          failures: number
          discard_requested: boolean
        }
        Insert: {
          document_id: string
          queue_message_id: number
          file_path: string
          file_name: string
          title: string
          mime_type: string
          size_bytes: number
          lease_token?: string | null
          lease_until?: string | null
          snapshot_hash?: string | null
          failures?: number
          discard_requested?: boolean
        }
        Update: Partial<Database["public"]["Tables"]["document_indexing_jobs"]["Row"]>
        Relationships: [
          {
            foreignKeyName: "document_indexing_jobs_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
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
          mime_type: string
          size_bytes: number
          status: string
          title: string
          updated_at: string
          user_id: string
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
          mime_type: string
          size_bytes: number
          status?: string
          title: string
          updated_at?: string
          user_id: string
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
          mime_type?: string
          size_bytes?: number
          status?: string
          title?: string
          updated_at?: string
          user_id?: string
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
            foreignKeyName: "messages_conversation_id_user_id_fkey"
            columns: ["conversation_id", "user_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id", "user_id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      enqueue_document_indexing: {
        Args: {
          p_id: string
          p_upload_id: string
          p_replace: boolean
          p_title: string
          p_file_name: string
          p_mime_type: string
          p_size_bytes: number
        }
        Returns: Database["public"]["Tables"]["documents"]["Row"]
      }
      claim_document_indexing: {
        Args: { p_lease_token: string }
        Returns: {
          document_id: string
          user_id: string
          file_name: string
          file_path: string
          mime_type: string
          chunk_count: number
          snapshot_hash: string | null
          discard_requested: boolean
        }[]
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
        Returns: string | null
      }
      update_indexing_job: {
        Args: { p_id: string; p_token: string; p_action: string; p_message: string }
        Returns: boolean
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

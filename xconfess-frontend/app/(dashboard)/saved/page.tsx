"use client";

import { useState, useEffect, useCallback } from "react";
import { AuthGuard } from "@/app/components/AuthGuard";
import apiClient from "@/app/lib/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tag,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Lock,
  RefreshCw,
} from "lucide-react";
import { useGlobalToast } from "@/app/components/common/Toast";

/** Maximum label name length matching the backend constraint. */
const LABEL_NAME_MAX_LENGTH = 64;

interface Label {
  id: number;
  name: string;
  createdAt: string;
}

interface Confession {
  id: string;
  message: string;
  createdAt: string;
}

function LabelSkeleton() {
  return (
    <div className="flex items-center gap-2 animate-pulse" aria-hidden="true">
      <div className="h-7 w-24 rounded-full bg-zinc-200 dark:bg-zinc-700" />
      <div className="h-7 w-16 rounded-full bg-zinc-200 dark:bg-zinc-700" />
    </div>
  );
}

function ConfessionSkeleton() {
  return (
    <div className="space-y-2 animate-pulse" aria-hidden="true">
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          className="h-14 rounded-lg bg-zinc-200 dark:bg-zinc-700"
        />
      ))}
    </div>
  );
}

export default function SavedCollectionsPage() {
  const toast = useGlobalToast();

  const [labels, setLabels] = useState<Label[]>([]);
  const [selectedLabel, setSelectedLabel] = useState<Label | null>(null);
  const [confessions, setConfessions] = useState<Confession[]>([]);

  const [labelsLoading, setLabelsLoading] = useState(true);
  const [confessionsLoading, setConfessionsLoading] = useState(false);
  const [labelsError, setLabelsError] = useState<string | null>(null);

  const [newLabelName, setNewLabelName] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const fetchLabels = useCallback(async () => {
    try {
      setLabelsLoading(true);
      setLabelsError(null);
      const res = await apiClient.get<Label[]>("/confession-labels");
      setLabels(res.data ?? []);
    } catch {
      setLabelsError("Could not load your labels. Please try again.");
    } finally {
      setLabelsLoading(false);
    }
  }, []);

  const fetchConfessions = useCallback(async (labelId: number) => {
    try {
      setConfessionsLoading(true);
      const res = await apiClient.get<Confession[]>(
        `/confession-labels/${labelId}/confessions`,
      );
      setConfessions(res.data ?? []);
    } catch {
      toast.error("Could not load confessions for this label.");
      setConfessions([]);
    } finally {
      setConfessionsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchLabels();
  }, [fetchLabels]);

  useEffect(() => {
    if (selectedLabel) {
      fetchConfessions(selectedLabel.id);
    } else {
      setConfessions([]);
    }
  }, [selectedLabel, fetchConfessions]);

  const handleCreateLabel = async () => {
    const name = newLabelName.trim();
    if (!name || name.length > LABEL_NAME_MAX_LENGTH) return;
    try {
      setIsCreating(true);
      const res = await apiClient.post<Label>("/confession-labels", { name });
      setLabels((prev) => [...prev, res.data]);
      setNewLabelName("");
      toast.success(`Label "${res.data.name}" created.`);
    } catch (err: any) {
      if (err?.response?.status === 409) {
        toast.error("A label with that name already exists.");
      } else {
        toast.error("Failed to create label. Please try again.");
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteLabel = async (label: Label) => {
    try {
      await apiClient.delete(`/confession-labels/${label.id}`);
      setLabels((prev) => prev.filter((l) => l.id !== label.id));
      if (selectedLabel?.id === label.id) {
        setSelectedLabel(null);
      }
      toast.success(`Label "${label.name}" deleted.`);
    } catch {
      toast.error("Failed to delete label.");
    }
  };

  const beginEdit = (label: Label) => {
    setEditingId(label.id);
    setEditingName(label.name);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditingName("");
  };

  const handleSaveEdit = async (label: Label) => {
    const name = editingName.trim();
    if (!name || name.length > LABEL_NAME_MAX_LENGTH) return;
    try {
      setIsSavingEdit(true);
      const res = await apiClient.patch<Label>(`/confession-labels/${label.id}`, {
        name,
      });
      setLabels((prev) =>
        prev.map((l) => (l.id === label.id ? res.data : l)),
      );
      if (selectedLabel?.id === label.id) {
        setSelectedLabel(res.data);
      }
      cancelEdit();
    } catch (err: any) {
      if (err?.response?.status === 409) {
        toast.error("A label with that name already exists.");
      } else {
        toast.error("Failed to rename label.");
      }
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleRemoveAssignment = async (confessionId: string) => {
    if (!selectedLabel) return;
    try {
      await apiClient.delete(
        `/confession-labels/${selectedLabel.id}/confessions/${confessionId}`,
      );
      setConfessions((prev) => prev.filter((c) => c.id !== confessionId));
    } catch {
      toast.error("Failed to remove confession from this label.");
    }
  };

  return (
    <AuthGuard>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex items-center gap-3">
          <Lock className="h-5 w-5 text-zinc-500" aria-hidden="true" />
          <h1 className="text-2xl font-bold text-zinc-950 dark:text-white">
            Saved Collections
          </h1>
          <Badge variant="secondary" className="text-xs">
            Private
          </Badge>
        </div>

        <p className="mb-8 text-sm text-zinc-500 dark:text-zinc-400">
          Labels are private to your account and are never visible to confession
          authors or other readers.
        </p>

        <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
          {/* Label panel */}
          <aside>
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Tag className="h-4 w-4" />
                  Your Labels
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* New label form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleCreateLabel();
                  }}
                  className="flex gap-2"
                >
                  <Input
                    aria-label="New label name"
                    placeholder="New label…"
                    value={newLabelName}
                    onChange={(e) => setNewLabelName(e.target.value)}
                    maxLength={LABEL_NAME_MAX_LENGTH}
                    disabled={isCreating}
                    className="text-sm"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isCreating || !newLabelName.trim()}
                    aria-label="Create label"
                  >
                    <Plus className="h-4 w-4" />
                  </Button>
                </form>

                {labelsError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 text-xs text-red-600"
                  >
                    <span>{labelsError}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={fetchLabels}
                      className="h-auto p-0 text-xs"
                    >
                      <RefreshCw className="h-3 w-3 mr-1" />
                      Retry
                    </Button>
                  </div>
                )}

                {labelsLoading ? (
                  <LabelSkeleton />
                ) : labels.length === 0 ? (
                  <p className="text-xs text-zinc-400">
                    No labels yet. Create one above.
                  </p>
                ) : (
                  <ul
                    className="space-y-1"
                    aria-label="Your private labels"
                    role="list"
                  >
                    {labels.map((label) => (
                      <li key={label.id}>
                        {editingId === label.id ? (
                          <form
                            className="flex items-center gap-1"
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleSaveEdit(label);
                            }}
                          >
                            <Input
                              aria-label="Rename label"
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              maxLength={LABEL_NAME_MAX_LENGTH}
                              disabled={isSavingEdit}
                              className="h-7 text-sm"
                            />
                            <Button
                              type="submit"
                              size="sm"
                              variant="ghost"
                              disabled={isSavingEdit || !editingName.trim()}
                              aria-label="Save rename"
                              className="h-7 w-7 p-0"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={cancelEdit}
                              aria-label="Cancel rename"
                              className="h-7 w-7 p-0"
                            >
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </form>
                        ) : (
                          <div
                            className={`group flex items-center justify-between rounded-md px-2 py-1.5 cursor-pointer transition-colors ${
                              selectedLabel?.id === label.id
                                ? "bg-zinc-100 dark:bg-zinc-800"
                                : "hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                            }`}
                            onClick={() =>
                              setSelectedLabel(
                                selectedLabel?.id === label.id ? null : label,
                              )
                            }
                            role="button"
                            aria-pressed={selectedLabel?.id === label.id}
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                setSelectedLabel(
                                  selectedLabel?.id === label.id ? null : label,
                                );
                              }
                            }}
                          >
                            <span className="text-sm text-zinc-900 dark:text-zinc-100 truncate">
                              {label.name}
                            </span>
                            <span className="flex gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  beginEdit(label);
                                }}
                                aria-label={`Rename label ${label.name}`}
                                className="h-6 w-6 p-0"
                              >
                                <Pencil className="h-3 w-3" />
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteLabel(label);
                                }}
                                aria-label={`Delete label ${label.name}`}
                                className="h-6 w-6 p-0 text-red-500 hover:text-red-600"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            </span>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </aside>

          {/* Confession list */}
          <section aria-label="Confessions in selected label">
            <Card className="h-full">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  {selectedLabel
                    ? `Confessions — ${selectedLabel.name}`
                    : "Select a label to view confessions"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {!selectedLabel ? (
                  <p className="text-sm text-zinc-400">
                    Choose a label from the panel to see the saved confessions
                    tagged with it.
                  </p>
                ) : confessionsLoading ? (
                  <ConfessionSkeleton />
                ) : confessions.length === 0 ? (
                  <p className="text-sm text-zinc-400">
                    No confessions assigned to this label yet.
                  </p>
                ) : (
                  <ul className="space-y-3" role="list">
                    {confessions.map((c) => (
                      <li
                        key={c.id}
                        className="group flex items-start justify-between gap-3 rounded-lg border border-zinc-200 dark:border-zinc-800 p-4"
                      >
                        <p className="text-sm text-zinc-800 dark:text-zinc-200 line-clamp-3 flex-1">
                          {c.message}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => handleRemoveAssignment(c.id)}
                          aria-label="Remove from this label"
                          className="h-7 w-7 p-0 text-zinc-400 hover:text-red-500 flex-shrink-0"
                        >
                          <X className="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </section>
        </div>
      </div>
    </AuthGuard>
  );
}

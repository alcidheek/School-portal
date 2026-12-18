import { useCallback, useEffect, useRef, useState } from "react";
import {
  getTeacherProfile,
  type TeacherProfile,
} from "../../services/teacherProfileService.ts";
import {
  getSchoolBranding,
} from "../../services/classResultReviewService.ts";
import type { SchoolBranding } from "../../components/results/ReportCardPdf.tsx";
import {
  getMediaObjectUrl,
  type MediaKind,
} from "../../services/mediaService.ts";

type ProfileMediaKind = Extract<MediaKind, "profile-picture" | "signature">;

export default function useTeacherProfile() {
  const [profile, setProfile] = useState<TeacherProfile | null>(null);
  const [school, setSchool] = useState<SchoolBranding | null>(null);
  const [media, setMedia] = useState<Record<ProfileMediaKind, string | null>>({
    "profile-picture": null,
    signature: null,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const generation = useRef(0);
  const urls = useRef(new Set<string>());

  const refreshMedia = useCallback(async (kind: ProfileMediaKind) => {
    const currentGeneration = generation.current;
    const url = await getMediaObjectUrl(kind);

    if (generation.current !== currentGeneration) {
      if (url) URL.revokeObjectURL(url);
      return;
    }

    if (url) urls.current.add(url);
    setMedia((previous) => ({ ...previous, [kind]: url }));
  }, []);

  useEffect(() => {
    const currentGeneration = ++generation.current;
    const controller = new AbortController();
    const ownedUrls = urls.current;
    let active = true;

    async function load() {
      setLoading(true);
      setLoadError("");

      const results = await Promise.allSettled([
        getTeacherProfile(),
        getSchoolBranding(),
        getMediaObjectUrl("profile-picture", controller.signal),
        getMediaObjectUrl("signature", controller.signal),
      ] as const);

      if (!active) {
        for (const result of [results[2], results[3]]) {
          if (result.status === "fulfilled" && result.value) {
            URL.revokeObjectURL(result.value);
          }
        }
        return;
      }

      const [user, branding, picture, signature] = results;
      if (user.status === "fulfilled") setProfile(user.value);
      else setProfile(null);

      setSchool(branding.status === "fulfilled" ? branding.value : null);

      for (const result of [picture, signature]) {
        if (result.status === "fulfilled" && result.value) {
          ownedUrls.add(result.value);
        }
      }
      setMedia({
        "profile-picture":
          picture.status === "fulfilled" ? picture.value : null,
        signature:
          signature.status === "fulfilled" ? signature.value : null,
      });

      const failures: string[] = [];
      if (user.status === "rejected") {
        failures.push("Unable to load your profile.");
      }
      if (branding.status === "rejected") {
        failures.push("School information is unavailable.");
      }
      if (picture.status === "rejected") {
        failures.push("Profile picture preview is unavailable.");
      }
      if (signature.status === "rejected") {
        failures.push("Signature preview is unavailable.");
      }
      setLoadError(failures.join(" "));
      setLoading(false);
    }

    void load();

    return () => {
      active = false;
      controller.abort();
      if (generation.current === currentGeneration) {
        generation.current++;
      }
      for (const url of ownedUrls) URL.revokeObjectURL(url);
      ownedUrls.clear();
    };
  }, [reloadKey]);

  return {
    profile,
    setProfile,
    school,
    media,
    refreshMedia,
    loading,
    loadError,
    reload: () => setReloadKey((value) => value + 1),
  };
}

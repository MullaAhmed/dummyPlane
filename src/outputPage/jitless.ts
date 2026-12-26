import { z } from "zod/v4";

// The page allows no code made from text: zod, which the kit reads arguments with, is told not to try.
z.config({ jitless: true });

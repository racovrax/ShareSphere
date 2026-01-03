package com.paw.sharesphere.dto;

import com.fasterxml.jackson.annotation.JsonFormat;

import java.time.LocalDateTime;
import java.util.List;

public record SphereDetailDto(
        Long id,
        String name,
        String description,
        String role,
        @JsonFormat(shape = JsonFormat.Shape.STRING, pattern = "yyyy-MM-dd'T'HH:mm:ss")
        LocalDateTime createdAt,
        int memberCount,
        int documentCount,
        UserDto owner,
        List<MemberDto> members,
        List<DocumentResponseDto> recentDocuments
) {}

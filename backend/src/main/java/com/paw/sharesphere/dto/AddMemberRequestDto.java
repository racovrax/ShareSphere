package com.paw.sharesphere.dto;

import jakarta.validation.constraints.NotNull;

public record AddMemberRequestDto(
        @NotNull(message = "User ID is required")
        Long userId
) {}

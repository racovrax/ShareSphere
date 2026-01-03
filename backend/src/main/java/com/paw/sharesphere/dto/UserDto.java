package com.paw.sharesphere.dto;

public record UserDto(
        Long id,
        String email,
        String firstName,
        String lastName
) {}
